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
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "Google Generative AI API key is missing. Add GEMINI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY to .env.local and restart the dev server.",
      },
      { status: 503 }
    );
  }

  let body: ChatRequestBody;
  try {
    body = (await request.json()) as ChatRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const userMessage = (body.userMessage ?? "").trim();
  const attachments = Array.isArray(body.attachments) ? body.attachments : [];

  if (!userMessage && attachments.length === 0) {
    return NextResponse.json(
      { error: "Provide a message or attach study slides/notes." },
      { status: 400 }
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
    stageName: body.stageName,
    notesText: body.notesText,
    weaknessLogs: body.weaknessLogs,
  });

  const history = normalizeGeminiHistory(
    Array.isArray(body.messages) ? body.messages : []
  );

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
      model: "gemini-2.5-flash",
      systemInstruction,
    });

    const chat = model.startChat({ history });
    const result = await chat.sendMessage(userParts);
    const rawText = result.response.text();

    const parsed = parseTutorResponse(rawText, currentLevel, currentStreak);
    return NextResponse.json(parsed);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Gemini API request failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
