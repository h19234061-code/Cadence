/** What's left before each topic of a test counts as ready. No AI. */
import { plusDays, type StudyCard } from "@/lib/cards";
import type { MockResult } from "@/lib/testPlan";

export const PASS = 0.85;
const SAMPLE = 10;

export interface ReadyState {
  /** Cards you compared with your file and found right. */
  right?: Record<string, boolean>;
  /** Wrong cards found, per topic. */
  wrong?: Record<string, number>;
  /** Your mark for each worksheet solved on paper. */
  sheets?: Record<string, { score: number; outOf: number; day: string }>;
  /** The day you redrew a topic's diagrams. */
  drawn?: Record<string, string>;
  /** How many mocks you'd sat when you last redid a topic's missed questions. */
  repaired?: Record<string, number>;
}

/** Ten cards, or every card once two turn out wrong. */
export function cardsToCheck(topicId: string, cards: StudyCard[], state: ReadyState) {
  const need = (state.wrong?.[topicId] ?? 0) >= 2 ? cards.length : Math.min(SAMPLE, cards.length);
  const done = cards.filter((c) => state.right?.[c.id]).length;
  return { left: Math.max(0, need - done), next: cards.find((c) => !state.right?.[c.id]) };
}

/** Why a topic isn't ready yet. Empty means ready. */
export function notReady(
  topic: { id: string; name: string },
  cards: StudyCard[],
  sheetIds: string[],
  mocks: MockResult[],
  state: ReadyState
): string[] {
  const { left } = cardsToCheck(topic.id, cards, state);
  const unmarked = sheetIds.filter((id) => !state.sheets?.[id]).length;
  const result = [...mocks].reverse().flatMap((m) => m.byTopic).find((t) => t.name === topic.name);
  return [
    cards.length === 0 ? "no cards yet" : left > 0 ? `${left} cards to check` : "",
    unmarked > 0 ? `${unmarked} worksheets to solve` : "",
    state.drawn?.[topic.id] ? "" : "diagrams not done",
    !result ? "no mock score yet" : result.score / result.total < PASS ? `mock ${Math.round((100 * result.score) / result.total)}%, needs 85%` : "",
  ].filter(Boolean);
}

/** Two timed mocks: 11 and 4 days before the test. */
export function mockDates(testDay: string, mocks: MockResult[]) {
  const second = plusDays(testDay, -4);
  return [
    { day: plusDays(testDay, -11), done: mocks.some((m) => m.day >= plusDays(testDay, -14) && m.day < plusDays(testDay, -7)) },
    { day: second, done: mocks.some((m) => m.day >= plusDays(testDay, -7)) },
  ];
}

/** What you lost marks on, when the latest mock left this topic under 85%. */
export function toRepair(topic: { id: string; name: string }, cards: StudyCard[], mocks: MockResult[], state: ReadyState) {
  const last = mocks[mocks.length - 1];
  const result = last?.byTopic.find((t) => t.name === topic.name);
  if (!result || result.score / result.total >= PASS || (state.repaired?.[topic.id] ?? 0) >= mocks.length) return [];
  return cards.filter((c) => last.missed?.includes(c.id));
}

/** The original in Google Drive, for a file that came from Classroom. */
export const driveUrl = (source: string | null | undefined) =>
  source?.startsWith("classroom-file:")
    ? `https://drive.google.com/file/d/${encodeURIComponent(source.slice("classroom-file:".length))}/view`
    : undefined;

export interface Task {
  title: string;
  how: string;
  minutes: number;
  url?: string;
  /** Other Ready check jobs waiting behind this one. */
  more: number;
}

/** The one extra job for today: a due mock first, then the earliest topic in `topics` with something left. */
export function extraTask(
  topics: Array<{ name: string; id: string; cards: StudyCard[]; sheets: Array<{ id: string; title: string; url?: string }> }>,
  mocks: MockResult[],
  state: ReadyState,
  today: string,
  testDay: string
): Task | null {
  const jobs: Array<Omit<Task, "more">> = [];
  // Only the latest mock that has come due: a missed first one isn't owed twice.
  const mock = mockDates(testDay, mocks).filter((m) => m.day <= today).pop();
  if (mock && !mock.done && today < testDay && topics.some((t) => t.cards.length > 0)) {
    jobs.push({
      title: "Sit a timed mock exam",
      how: "Open your test, then Test tools, then Mock exam. No notes. Write each answer, then mark yourself strictly and save the score.",
      minutes: 30,
    });
  }
  for (const t of topics) {
    const missed = toRepair(t, t.cards, mocks, state);
    if (missed.length > 0) {
      jobs.push({
        title: `Repair ${t.name}: ${missed.length} missed in your mock`,
        how: "Open your test, then Test tools, then Ready check. Reread the source of each, cover the answer and redo it on paper.",
        minutes: Math.min(20, missed.length * 3),
      });
    }
  }
  for (const t of topics) {
    const { left } = cardsToCheck(t.id, t.cards, state);
    if (left > 0) {
      jobs.push({
        title: `Check ${left} ${t.name} cards`,
        how: "Open your test, then Test tools, then Ready check. Compare each card with your file and tap Right or Wrong.",
        minutes: Math.max(2, Math.min(15, left)),
      });
    }
    for (const sheet of t.sheets.filter((s) => !state.sheets?.[s.id])) {
      jobs.push({
        title: `Solve on paper: ${sheet.title}`,
        how: "Start from a blank copy with the answers hidden. Mark it strictly, then enter your mark under Test tools, Ready check.",
        minutes: 20,
        url: sheet.url,
      });
    }
    if (!state.drawn?.[t.id]) {
      jobs.push({
        title: `Redraw the ${t.name} diagrams`,
        how: "Draw them from memory, compare with your slides, then tap Done under Test tools, Ready check (also if there are none).",
        minutes: 10,
      });
    }
  }
  return jobs.length ? { ...jobs[0], more: jobs.length - 1 } : null;
}
