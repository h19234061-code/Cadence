/** Asks Gemini what each file is and which topic it belongs to, 8 files to a request. */
import { aiFetch } from "@/lib/apiClient";

export const AI_BATCH = 8;

export interface FileVerdict {
  /** A topic id, or "" when the file isn't about this test. */
  topic: string;
  sheet: boolean;
}

/** The start, middle and end, so a few closing questions don't make notes look like a worksheet. */
const sample = (text: string) => {
  if (text.length <= 2600) return text;
  const middle = Math.floor(text.length / 2);
  return `${text.slice(0, 1100)}\n...\n${text.slice(middle - 400, middle + 400)}\n...\n${text.slice(-690)}`;
};

export async function readWithAi(
  key: string,
  topics: Array<{ id: string; name: string }>,
  files: Array<{ id: string; title: string; text: string }>,
  guide = ""
): Promise<Record<string, FileVerdict>> {
  const res = await aiFetch("/api/study-guide", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-gemini-key": key },
    body: JSON.stringify({
      topics: topics.map((t) => t.name),
      context: guide.slice(0, 4000),
      items: files.map((f) => ({ id: f.id, title: f.title, excerpt: sample(f.text) })),
    }),
    signal: AbortSignal.timeout(65_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    matches?: Array<{ id?: unknown; topic?: unknown; worksheet?: unknown }>;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error ?? "The AI didn't answer.");
  const found: Record<string, FileVerdict> = {};
  for (const match of data.matches ?? []) {
    const file = files.find((f) => f.id === match?.id);
    const index = match?.topic;
    if (!file || typeof index !== "number" || typeof match.worksheet !== "boolean") continue;
    const topic = index === -1 ? "" : topics[index]?.id;
    if (topic !== undefined) found[file.id] = { topic, sheet: match.worksheet };
  }
  return found;
}
