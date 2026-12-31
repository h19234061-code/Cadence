/** Runtime checks for everything the AI routes accept. */
import { AI_IMAGE_TYPES } from "@/lib/model";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly retryAfter?: number
  ) {
    super(message);
  }
}

export function errorResponse(err: ApiError): Response {
  return Response.json(
    { error: err.message, ...(err.code ? { code: err.code } : {}) },
    { status: err.status, headers: err.retryAfter ? { "Retry-After": String(err.retryAfter) } : {} }
  );
}

/** Vercel refuses bodies over 4.5 MB, so no real request is larger. */
export const MAX_BODY_BYTES = 4_500_000;
export const MAX_BASE64_CHARS = 3_500_000;

export type Fields = Record<string, unknown>;

export function isGeminiKey(key: string): boolean {
  return /^[\x21-\x7e]{20,200}$/.test(key);
}

/** Reads a JSON object, stopping as soon as it is too large. */
export async function readJson(request: Request, maxBytes = MAX_BODY_BYTES): Promise<Fields> {
  const tooLarge = new ApiError(413, "That request is too large. Send less text or a smaller file.");
  if (Number(request.headers.get("content-length")) > maxBytes) throw tooLarge;

  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge;
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, "Invalid JSON request body.");
  }
  return object(parsed, "body");
}

const bad = (name: string) => new ApiError(400, `Invalid request: ${name}.`);

// A missing field and null mean the same thing.
const absent = (value: unknown) => value === undefined || value === null;

export function object(value: unknown, name: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw bad(name);
  return value as Fields;
}

export function text(value: unknown, name: string, max: number): string | undefined {
  if (absent(value)) return undefined;
  if (typeof value !== "string") throw bad(name);
  if (value.length > max) throw new ApiError(413, `Invalid request: ${name} is too long.`);
  return value;
}

export function flag(value: unknown, name: string): boolean {
  if (absent(value)) return false;
  if (typeof value !== "boolean") throw bad(name);
  return value;
}

export function number(value: unknown, name: string): number | undefined {
  if (absent(value)) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw bad(name);
  return value;
}

export function list(value: unknown, name: string, max: number): unknown[] {
  if (absent(value)) return [];
  if (!Array.isArray(value)) throw bad(name);
  if (value.length > max) throw new ApiError(413, `Invalid request: too many ${name}.`);
  return value;
}

export function oneOf<T extends string>(value: unknown, name: string, allowed: readonly T[]): T | undefined {
  if (absent(value)) return undefined;
  if (!allowed.includes(value as T)) throw bad(name);
  return value as T;
}

/** Text formats that are deliberately read. */
const TEXT_TYPES = ["text/plain", "text/markdown", "text/x-markdown", "text/csv"];

/** "Text/Plain; charset=utf-8" and "text/plain" are the same type. */
export const baseType = (value: unknown) => {
  const type = typeof value === "string" ? value.split(";")[0].trim().toLowerCase() : "";
  return type === "image/jpg" ? "image/jpeg" : type;
};

export const isReadableType = (type: string) =>
  type === "application/pdf" || AI_IMAGE_TYPES.includes(type) || TEXT_TYPES.includes(type);

/** What the first bytes say a file is, or "" when it is none of the supported kinds. */
export function sniff(head: Buffer): string {
  const at = (from: number, to: number) => head.toString("latin1", from, to);
  // PDF readers allow some junk before the marker.
  if (head.subarray(0, 1024).includes("%PDF-")) return "application/pdf";
  if (at(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (at(0, 3) === "\xff\xd8\xff") return "image/jpeg";
  if (at(0, 4) === "RIFF" && at(8, 12) === "WEBP") return "image/webp";
  if (at(4, 8) === "ftyp") {
    const brand = at(8, 12);
    if (/^(heic|heix|hevc|hevx|heim|heis)$/.test(brand)) return "image/heic";
    // AVIF can use the same outer brand, and Gemini doesn't read it.
    if (/^(mif1|msf1)$/.test(brand) && !at(12, 64).includes("avif")) return "image/heif";
  }
  return "";
}

// Control characters that real text files don't hold. Tab, newlines and form feed are fine.
const BINARY = /[\x00-\x08\x0e-\x1a\x1c-\x1f]/;

/** The file's words, or null when it isn't valid UTF-8 (or UTF-16 with a byte order mark). */
function decodeText(bytes: Buffer): string | null {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  try {
    const words = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return BINARY.test(words) ? null : words;
  } catch {
    return null;
  }
}

export type FilePart =
  | { kind: "inline"; mimeType: string; data: string }
  | { kind: "text"; text: string };

/**
 * Turns checked base64 into what Gemini is given: text files as their words, images and PDFs
 * as they are. The content has to match: a wrongly labelled image is sent as what it really is.
 */
export function filePart(mimeType: string, data: string, refusal: string): FilePart {
  const refuse = new ApiError(415, refusal);
  if (!isReadableType(mimeType)) throw refuse;
  if (mimeType.startsWith("text/")) {
    const words = decodeText(Buffer.from(data, "base64"));
    if (words === null) throw refuse;
    return { kind: "text", text: words };
  }
  const real = sniff(Buffer.from(data.slice(0, 1368), "base64"));
  const matches = mimeType === "application/pdf" ? real === mimeType : real.startsWith("image/");
  if (!matches) throw refuse;
  return { kind: "inline", mimeType: real, data };
}

export function base64(value: unknown, name: string, max = MAX_BASE64_CHARS): string | undefined {
  const data = text(value, name, max);
  if (!data) return undefined;
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw bad(`${name} is not valid base64`);
  return data;
}
