/** The request body of each AI route, checked and trimmed to what is actually used. */
import {
  ApiError, MAX_BASE64_CHARS, base64, baseType, filePart, flag, isReadableType, list, number, object, oneOf, text,
  type Fields, type FilePart,
} from "@/lib/apiValidation";
import type { GemName, TutorMode } from "@/lib/gems";
import { UNREADABLE_IMAGE } from "@/lib/model";

/** Says what to do about a file that was refused. */
const because = (type: string, otherwise: string) =>
  type.startsWith("image/") && !isReadableType(type) ? `Sorry, ${UNREADABLE_IMAGE}`
    : type.startsWith("text/") ? "That isn't a readable text file. Save it as UTF-8 text (.txt or .md)."
      : otherwise;

/** Longer text is refused. Anything under this is trimmed to the length each prompt uses. */
const LONG = 1_000_000;

export interface CardsRequest {
  action: "make" | "check" | "explain" | "read";
  text: string;
  file?: { mimeType: string; data: string };
  question: string;
  answer: string;
  typed: string;
  count: number;
  exact: boolean;
  style: string;
}

export function parseCards(body: Fields): CardsRequest {
  const action = oneOf(body.action, "action", ["make", "check", "explain", "read"]);
  if (!action) throw new ApiError(400, "Invalid request: action.");
  const request: CardsRequest = {
    action,
    text: (text(body.text, "text", LONG) ?? "").slice(0, 40_000),
    question: (text(body.question, "question", LONG) ?? "").slice(0, 500),
    answer: (text(body.answer, "answer", LONG) ?? "").slice(0, 1000),
    typed: (text(body.typed, "typed", LONG) ?? "").slice(0, 2000),
    count: Math.min(20, Math.max(1, Math.floor(number(body.count, "count") ?? 20))),
    exact: flag(body.exact, "exact"),
    style: text(body.style, "style", 50) ?? "",
  };
  if (action !== "make" && action !== "read") return request;

  const refusal = action === "read" ? "Only a photo or PDF up to 2.5 MB can be read." : "Add notes, or a smaller file.";
  const data = base64(body.data, "data");
  if (data) {
    const type = baseType(body.mimeType ?? (action === "make" ? "application/pdf" : ""));
    const part = filePart(type, data, because(type, refusal));
    if (part.kind === "inline") request.file = { mimeType: part.mimeType, data };
    // Only "make" reads text files: a scan is a photo or PDF.
    else if (action === "make") request.text = part.text.slice(0, 40_000);
    else throw new ApiError(415, refusal);
  }
  if (!request.file && (action === "read" || !request.text.trim())) throw new ApiError(400, refusal);
  return request;
}

export type GuideRequest =
  | { kind: "guide"; text: string; file?: { mimeType: string; data: string } }
  | { kind: "match"; topics: string[]; context: string; items: Array<{ id: string; title: string; excerpt: string }> };

export function parseGuide(body: Fields): GuideRequest {
  if (body.guide !== undefined && body.guide !== null) {
    const guide = object(body.guide, "guide");
    const data = base64(guide.data, "data");
    let words = (text(guide.text, "text", LONG * 4) ?? "").slice(0, 20_000);
    let file: { mimeType: string; data: string } | undefined;
    if (data) {
      const type = baseType(guide.mimeType ?? "application/pdf");
      const part = filePart(type, data, because(type, "That kind of file can't be read."));
      if (part.kind === "inline") file = { mimeType: part.mimeType, data };
      else words = part.text.slice(0, 20_000);
    }
    if (!file && !words.trim()) throw new ApiError(400, "No readable study guide.");
    return { kind: "guide", text: words, file };
  }
  const topics = list(body.topics, "topics", 500).map((t) => text(t, "topic", 2000) ?? "").slice(0, 80);
  const items = list(body.items, "items", 8).map((value) => {
    const item = object(value, "item");
    return {
      id: text(item.id, "id", 500) ?? "",
      title: (text(item.title, "title", LONG) ?? "").slice(0, 500),
      excerpt: (text(item.excerpt, "excerpt", LONG) ?? "").slice(0, 2600),
    };
  });
  if (!topics.length || !items.length) throw new ApiError(400, "Send topics and items to sort.");
  return { kind: "match", topics, context: (text(body.context, "context", LONG) ?? "").slice(0, 4000), items };
}

export function parseDrill(body: Fields): { material: string; mixed: boolean } {
  const material = text(body.material, "material", LONG * 2);
  if (!material?.trim()) throw new ApiError(400, "No material to drill.");
  return { material: material.slice(0, 20_000), mixed: flag(body.mixed, "mixed") };
}

const GEMS: readonly GemName[] = [
  "Concept Explorer", "Math Boss Tutor", "Science Mastery Tutor",
  "English & Writing Coach", "Econ & Business Strategist", "Project & Assignment Architect",
];
const MODES: readonly TutorMode[] = [
  "MASTERY_LADDER", "COLD_REVIEW", "TIMED_PRACTICE_TEST", "FEYNMAN_TEACH_BACK", "SPEED_SPRINT", "WEAKNESS_RECOVERY",
];

export const CHAT_LIMITS = {
  userMessage: 8000,
  notesText: 80_000,
  stageName: 200,
  historyMessages: 40,
  historyText: 8000,
  attachments: 4,
  weaknessLogs: 30,
};

export interface ChatAttachment {
  name: string;
  /** Null when the type isn't one Gemini reads, so only the name is mentioned. */
  part: FilePart | null;
}

export function parseChat(body: Fields) {
  const userMessage = (text(body.userMessage, "userMessage", LONG) ?? "").trim().slice(0, CHAT_LIMITS.userMessage);

  const raw = list(body.attachments, "attachments", 100);
  if (raw.length > CHAT_LIMITS.attachments) {
    throw new ApiError(413, `Attach at most ${CHAT_LIMITS.attachments} files per message.`);
  }
  let size = 0;
  const attachments: ChatAttachment[] = [];
  for (const value of raw) {
    const file = object(value, "attachment");
    if (typeof file.dataBase64 === "string") size += file.dataBase64.length;
    if (size > MAX_BASE64_CHARS) throw new ApiError(413, "Those files are too large. Try fewer pages or a smaller file.");
    const dataBase64 = base64(file.dataBase64, "attachment data");
    // An empty file is left out, as before.
    if (!dataBase64 || !file.mimeType) continue;
    const name = (text(file.name, "attachment name", 2000) ?? "file").slice(0, 300);
    const type = baseType(file.mimeType);
    // Another type is never sent on. It doesn't fail the message, because a saved
    // file of that type would otherwise block every message about its test.
    const part = isReadableType(type)
      ? filePart(type, dataBase64, `${name} isn't a readable ${type.startsWith("text/") ? "text file" : type === "application/pdf" ? "PDF" : "image"}. ${type.startsWith("text/") ? "Save it as UTF-8 text, or remove it." : "Remove it and try again."}`)
      : null;
    attachments.push({ name, part });
  }
  if (!userMessage && raw.length === 0) throw new ApiError(400, "Provide a message or attach study slides/notes.");

  const messages = list(body.messages, "messages", 200)
    .slice(-CHAT_LIMITS.historyMessages)
    .map((value) => {
      const message = object(value, "message");
      const role = oneOf(message.role, "message role", ["user", "model"]);
      if (!role) throw new ApiError(400, "Invalid request: message role.");
      return { role, text: (text(message.text, "message text", LONG) ?? "").slice(0, CHAT_LIMITS.historyText) };
    });

  // These come from saved records, so a damaged one is skipped rather than blocking the tutor.
  const optional = (value: unknown) => (typeof value === "string" ? value.slice(0, 2000) : undefined);
  const weaknessLogs = list(body.weaknessLogs, "weaknessLogs", 5000)
    .slice(0, CHAT_LIMITS.weaknessLogs)
    .flatMap((value) => {
      const log = object(value, "weakness log");
      const concept = optional(log.concept);
      return concept
        ? [{ concept, mistake_explanation: optional(log.mistake_explanation), memory_hook: optional(log.memory_hook), resolved: log.resolved === true }]
        : [];
    });

  const currentLevel = Math.min(6, Math.max(1, number(body.currentLevel, "currentLevel") ?? 1));
  const requestedMode = oneOf(body.activeMode, "activeMode", MODES) ?? "MASTERY_LADDER";
  // Defense in depth for requests that alter only the mode: the client supplies
  // currentLevel, so this is not trusted authorization. A server-owned mastery
  // record is required before treating post-Level-5 modes as securely locked.
  const activeMode: TutorMode =
    currentLevel < 5 && !["MASTERY_LADDER", "COLD_REVIEW", "WEAKNESS_RECOVERY"].includes(requestedMode)
      ? "MASTERY_LADDER"
      : requestedMode;

  return {
    userMessage,
    attachments,
    messages,
    weaknessLogs,
    gemName: oneOf(body.gemName, "gemName", GEMS) ?? "Concept Explorer",
    activeMode,
    currentLevel,
    currentStreak: Math.max(0, number(body.currentStreak, "currentStreak") ?? 0),
    stageName: text(body.stageName, "stageName", LONG)?.slice(0, CHAT_LIMITS.stageName),
    notesText: text(body.notesText, "notesText", LONG * 2)?.slice(0, CHAT_LIMITS.notesText),
  };
}
