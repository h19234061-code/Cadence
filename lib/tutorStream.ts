import type { ParsedTutorResponse } from "@/lib/gems";

/** One line of the reply stream: a piece of text, then the graded result or a failure. */
export type TutorStreamLine = { delta: string } | { done: ParsedTutorResponse } | { error: string };

export const TUTOR_STREAM_TYPE = "application/x-ndjson";

const CUT_OFF = "The reply was cut off. Please try again.";

/** Hides the grading tags while a reply is still arriving, including a half-written one. */
export function visibleSoFar(raw: string): string {
  return raw
    .replace(/\[WEAKNESS_LOG:\s*(?:"[^"]*"|[^\]"])+\]/gi, "")
    .replace(/\[GRADE:[^\]]*\]/gi, "")
    .replace(/\[\s*Level\s+\d+\s*\|\s*Streak:\s*\d+\s*\/\s*\d+\s*\]/gi, "")
    .replace(/\[(?:WEAKNESS_LOG|GRADE|\s*Level)\b[\s\S]*$/i, "")
    .replace(/\[[\sA-Za-z_]{0,12}$/, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Reads a streamed reply, reporting the text so far, and returns the graded result. */
export async function readTutorStream(
  response: Response,
  onText: (visible: string) => void
): Promise<ParsedTutorResponse> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error(CUT_OFF);
  const decoder = new TextDecoder();
  let pending = "";
  let raw = "";
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new Error(CUT_OFF);
    });
    pending += decoder.decode(value, { stream: !done });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      const part = JSON.parse(line) as TutorStreamLine;
      if ("error" in part) throw new Error(part.error);
      if ("done" in part) return part.done;
      raw += part.delta;
      onText(visibleSoFar(raw));
    }
    if (done) throw new Error(CUT_OFF);
  }
}
