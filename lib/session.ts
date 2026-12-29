/** Plans one guided session a day for a test. No AI. */
import { paginate } from "@/lib/excerpt";
import { diffDays } from "@/lib/scheduler";
import type { TopicMark } from "@/lib/cards";
import { EXAM_DRILL, GUIDES, type Kind } from "@/lib/subjects";

/** The last days before a test are for weak topics and timed mixed practice. */
export const FINAL_DAYS = 3;
export const SESSION_MINUTES = 40;

export type Step = "lesson" | "recall" | "cards" | "practice" | "mixed" | "review" | "rate";

export interface Session {
  topicId: string;
  final: boolean;
  /** Older saved sessions have none. */
  kind?: Kind;
  steps: Array<{ step: Step; minutes: number }>;
}

// Not a bare "solutions": that is also a chemistry topic.
const WORKSHEET = /work ?sheet|exercise|exercice|practice|problem set|quiz|drill|solved|answer(s| key| sheet)|corrig/i;

const NOTES = /\.(pptx?|ppsx)$|(?<![a-z])(notes?|lessons?|slides?|summary|power ?point|ppt)(?![a-z])/i;

/** What a clear file name says: true for a worksheet, false for notes or slides, undefined when unsure. */
export function titleSheet(title: string): boolean | undefined {
  if (WORKSHEET.test(title)) return true;
  return NOTES.test(title.replace(/_/g, " ")) ? false : undefined;
}

/** Worksheets can hold the answers, so their text stays hidden until you've tried them. */
export function isWorksheet(file: { title: string; materialRole?: string; text?: string; sheet?: boolean }): boolean {
  // Your own switch on the file wins over any guess.
  if (file.sheet !== undefined) return file.sheet;
  const answers = file.text?.match(/^\s*(answer|ans)\s*\d*\s*:/gim)?.length ?? 0;
  return file.materialRole === "worksheets" || WORKSHEET.test(file.title) || answers >= 2;
}

/** A topic's notes as the lesson shows them. Worksheets are left out. */
export function readingNotes(files: Array<{ title: string; text: string; truncated?: boolean; materialRole?: string; sheet?: boolean }>) {
  const reading = files
    .filter((f) => !isWorksheet(f))
    .map((f) => `${f.title}\n${f.text}${f.truncated ? "\n[Cut off here. Open the original in Classroom for the rest.]" : ""}`)
    .join("\n\n");
  const notes = reading || "No notes found for this topic. Worksheets are kept for practice.";
  return { notes, pages: paginate(notes, 4000), empty: !reading };
}

interface Topic {
  id: string;
  mark: TopicMark | null;
}

const WEAKNESS: Record<string, number> = { RED: 0, YELLOW: 1, GREEN: 3 };

/**
 * The one session to do now. Topics not studied yet come first, in the guide's order, then the
 * weakest and longest untouched. A missed day just moves this along: nothing doubles up.
 */
export function nextSession(
  topics: Topic[],
  done: Record<string, string>,
  today: string,
  testDay: string,
  limitMinutes = 0,
  kind: Kind = "general"
): Session | null {
  if (topics.length === 0) return null;
  const final = diffDays(today, testDay) <= FINAL_DAYS;
  const weakness = (t: Topic) => (t.mark ? WEAKNESS[t.mark] : 2);
  const last = (t: Topic) => done[t.id] ?? "";
  const [topic] = [...topics].sort((a, b) =>
    final
      ? Number(last(a) === today) - Number(last(b) === today) || weakness(a) - weakness(b) || last(a).localeCompare(last(b))
      : Number(Boolean(last(a))) - Number(Boolean(last(b))) || weakness(a) - weakness(b) || last(a).localeCompare(last(b))
  );
  const shape: Array<[Step, number]> = final
    ? EXAM_DRILL[kind]
      ? [["mixed", 10], ["practice", 25], ["rate", 5]]
      : [["recall", 10], ["mixed", 25], ["rate", 5]]
    : [...GUIDES[kind].steps];
  // Earlier topics come back every day, or they fade until their turn returns.
  if (!final && topics.some((t) => t.id !== topic.id && last(t))) {
    const longest = shape.reduce((best, s, i) => (s[1] > shape[best][1] ? i : best), 0);
    shape[longest] = [shape[longest][0], shape[longest][1] - 6];
    shape.unshift(["review", 6]);
  }
  const scale = limitMinutes > 0 ? Math.min(1, limitMinutes / SESSION_MINUTES) : 1;
  return {
    topicId: topic.id,
    final,
    kind,
    steps: shape.map(([step, minutes]) => ({ step, minutes: Math.max(1, Math.round(minutes * scale)) })),
  };
}
