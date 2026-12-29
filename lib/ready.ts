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
