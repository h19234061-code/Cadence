import { GEMINI_MODEL } from "@/lib/model";
import { NextResponse } from "next/server";
import {
  GoogleGenerativeAI,
  type Content,
  type Part,
} from "@google/generative-ai";
import {
  buildGemSystemInstruction,
  parseTutorResponse,
  type GemName,
  type TutorMode,
} from "@/lib/gems";

// Gemini calls with PDFs/images can take longer than the default serverless limit.
export const maxDuration = 60;

interface ChatHistoryMessage {
  role: "user" | "model";
  text: string;
}

interface ChatAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
}

interface ChatRequestBody {
  gemName?: GemName;
  activeMode?: TutorMode;
  currentLevel?: number;
  currentStreak?: number;
  messages?: ChatHistoryMessage[];
  userMessage?: string;
  notesText?: string;
  stageName?: string;
  weaknessLogs?: Array<{
    concept: string;
    mistake_explanation?: string;
    memory_hook?: string;
    resolved?: boolean;
  }>;
  attachments?: ChatAttachment[];
}

const SUPPORTED_INLINE_MIME_PREFIXES = ["image/", "application/pdf"];

// Keeps a single request small enough for Vercel (4.5 MB body limit) and cheap for the caller.
const LIMITS = {
  userMessage: 8000,
  notesText: 80_000,
  stageName: 200,
  historyMessages: 40,
  historyText: 8000,
  attachments: 4,
  attachmentBase64Total: 3_500_000,
  weaknessLogs: 30,
};

/**
 * Each person uses their own Gemini key, sent with the request.
 * The server's key (env) is only used in local development, never in production,
 * so nobody can run up the owner's bill.
 */
function resolveApiKey(request: Request): string | null {
  const supplied = request.headers.get("x-gemini-key")?.trim();
  if (supplied) return supplied;
  if (process.env.NODE_ENV !== "production") {
    return (
      process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY || null
    );
  }
  return null;
}

function describeGeminiError(err: unknown): {
  status: number;
  error: string;
  code: string;
} {
  const message = err instanceof Error ? err.message.toLowerCase() : "";

  if (
    message.includes("api key not valid") ||
    message.includes("api_key_invalid") ||
    message.includes("api key expired") ||
    message.includes("[403") ||
    message.includes("permission_denied")
  ) {
    return {
      status: 401,
      code: "INVALID_KEY",
      error:
        "Google rejected that Gemini key. Check that you copied the whole key, then paste it again.",
    };
  }

  if (
    message.includes("[429") ||
    message.includes("quota") ||
    message.includes("resource_exhausted")
  ) {
    return {
      status: 429,
      code: "RATE_LIMITED",
      error:
        "You've hit your Gemini limit for now. Wait a minute and try again. Free keys have daily limits.",
    };
  }

  return {
    status: 502,
    code: "UPSTREAM_ERROR",
    error: "The tutor couldn't answer just now. Please try again.",
  };
}

function normalizeGeminiHistory(messages: ChatHistoryMessage[]): Content[] {
  const valid = messages.filter((m) => m.text && m.text.trim().length > 0);
  // Gemini startChat history must begin with a user turn
  const firstUserIdx = valid.findIndex((m) => m.role === "user");
  if (firstUserIdx === -1) {
    return [];
  }

  const sliced = valid.slice(firstUserIdx);
  const merged: Content[] = [];

  for (const msg of sliced) {
    const last = merged[merged.length - 1];
    if (last && last.role === msg.role) {
      const prevText =
        last.parts[0] && "text" in last.parts[0] ? last.parts[0].text ?? "" : "";
      last.parts = [{ text: `${prevText}\n\n${msg.text}`.trim() }];
    } else {
      merged.push({
        role: msg.role,
        parts: [{ text: msg.text }],
      });
    }
  }

  // Gemini startChat expects history to end on a model turn before sendMessage()
  if (merged.length > 0 && merged[merged.length - 1].role === "user") {
    merged.pop();
  }

  return merged;
}

export async function POST(request: Request) {
  const apiKey = resolveApiKey(request);
  if (!apiKey) {
    return NextResponse.json(
      {
        code: "NO_KEY",
        error: "Add your own Gemini key to use the tutor.",
      },
      { status: 401 }
    );
  }
  if (apiKey.length < 20 || apiKey.length > 200 || /\s/.test(apiKey)) {
    return NextResponse.json(
      {
        code: "INVALID_KEY",
        error: "That doesn't look like a Gemini key. Paste it again.",
      },
      { status: 401 }
    );
  }

  let body: ChatRequestBody;
  try {
    body = (await request.json()) as ChatRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const userMessage = (body.userMessage ?? "").trim().slice(0, LIMITS.userMessage);
  const attachments = Array.isArray(body.attachments) ? body.attachments : [];

  if (!userMessage && attachments.length === 0) {
    return NextResponse.json(
      { error: "Provide a message or attach study slides/notes." },
      { status: 400 }
    );
  }

  if (attachments.length > LIMITS.attachments) {
    return NextResponse.json(
      { error: `Attach at most ${LIMITS.attachments} files per message.` },
      { status: 413 }
    );
  }
  const attachmentSize = attachments.reduce(
    (sum, file) => sum + (file?.dataBase64?.length ?? 0),
    0
  );
  if (attachmentSize > LIMITS.attachmentBase64Total) {
    return NextResponse.json(
      { error: "Those files are too large. Try fewer pages or a smaller file." },
      { status: 413 }
    );
  }

  const gemName: GemName = body.gemName ?? "Concept Explorer";
  const activeMode: TutorMode = body.activeMode ?? "MASTERY_LADDER";
  const currentLevel = Number.isFinite(body.currentLevel)
    ? Math.min(6, Math.max(1, Number(body.currentLevel)))
    : 1;
  const currentStreak = Number.isFinite(body.currentStreak)
    ? Math.max(0, Number(body.currentStreak))
    : 0;

  const systemInstruction = buildGemSystemInstruction({
    gemName,
    activeMode,
    currentLevel,
    currentStreak,
    stageName:
      typeof body.stageName === "string"
        ? body.stageName.slice(0, LIMITS.stageName)
        : undefined,
    notesText:
      typeof body.notesText === "string"
        ? body.notesText.slice(0, LIMITS.notesText)
        : undefined,
    weaknessLogs: Array.isArray(body.weaknessLogs)
      ? body.weaknessLogs.slice(0, LIMITS.weaknessLogs)
      : undefined,
  });

  const recentHistory = (Array.isArray(body.messages) ? body.messages : [])
    .slice(-LIMITS.historyMessages)
    .map((m) => ({
      role: m.role,
      text: typeof m.text === "string" ? m.text.slice(0, LIMITS.historyText) : "",
    }));
  const history = normalizeGeminiHistory(recentHistory);

  const userParts: Part[] = [];
  const textSections: string[] = [];

  if (userMessage) {
    textSections.push(userMessage);
  }

  for (const file of attachments) {
    if (!file?.dataBase64 || !file?.mimeType) continue;
    const isBinarySupported = SUPPORTED_INLINE_MIME_PREFIXES.some((prefix) =>
      file.mimeType.startsWith(prefix)
    );
    if (isBinarySupported) {
      userParts.push({
        inlineData: {
          mimeType: file.mimeType,
          data: file.dataBase64,
        },
      });
      textSections.push(`[Attached class slide/file: ${file.name}]`);
    } else if (file.mimeType.startsWith("text/")) {
      const decoded = Buffer.from(file.dataBase64, "base64").toString("utf8");
      textSections.push(`[Attached note ${file.name}]:\n${decoded.slice(0, 8000)}`);
    }
  }

  userParts.unshift({
    text: textSections.join("\n\n") || "Please analyze the attached class slide.",
  });

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: GEMINI_MODEL,
      systemInstruction,
    });

    const chat = model.startChat({ history });
    const result = await chat.sendMessage(userParts);
    const rawText = result.response.text();

    const parsed = parseTutorResponse(rawText, currentLevel, currentStreak);
    return NextResponse.json(parsed);
  } catch (err) {
    // Never echo raw provider errors (they can include request details). Never log the key.
    const friendly = describeGeminiError(err);
    return NextResponse.json(
      { error: friendly.error, code: friendly.code },
      { status: friendly.status }
    );
  }
}
