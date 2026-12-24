import type { DeadlineType } from "@/lib/scheduler";
import type { DecayState } from "./types";

export type AssessmentKind =
  | "final" | "midterm" | "midyear" | "test" | "major_exam" | "quiz"
  | "graded_homework" | "project" | "lab_report" | "decay_only";

const TIER: Record<AssessmentKind, number> = {
  final: 1, midterm: 1, midyear: 1, test: 2, major_exam: 2,
  quiz: 3, graded_homework: 3, project: 4, lab_report: 4, decay_only: 5,
};

export const KIND_FROM_DEADLINE: Record<DeadlineType, AssessmentKind> = {
  FINAL: "final", EXAM: "test", QUIZ: "quiz", ASSIGNMENT: "graded_homework", PROJECT: "project",
};

export interface QueueItem {
  id: string;
  kind: AssessmentKind;
  dueAt: string | null; // ISO date-time
  unassistedCheckRequired: boolean;
  decayState: DecayState;
  confidenceScore: number;
  minutes: number;
}

export function buildQueue(items: QueueItem[], budgetMinutes: number, now: Date = new Date()) {
  const hoursLeft = (item: QueueItem) =>
    item.dueAt ? (Date.parse(item.dueAt) - now.getTime()) / 3_600_000 : Number.MAX_SAFE_INTEGER;
  const days = (item: QueueItem) => Math.floor(hoursLeft(item) / 24);
  const risk = (item: QueueItem) => (item.unassistedCheckRequired || item.decayState === "overdue" ? 0 : 1);

  // Anything more than three weeks away waits behind what is close, however big it is.
  const far = (item: QueueItem) => (days(item) > 21 ? 1 : 0);

  // A missed topic counts as three days closer, a well-known one as three days further off.
  const nearness = (item: QueueItem) =>
    days(item) + (risk(item) === 0 ? -3 : item.confidenceScore >= 0.8 ? 3 : 0);

  const sorted = [...items].sort(
    (a, b) =>
      far(a) - far(b) ||
      TIER[a.kind] - TIER[b.kind] ||
      nearness(a) - nearness(b) ||
      risk(a) - risk(b) ||
      a.confidenceScore - b.confidenceScore ||
      a.id.localeCompare(b.id)
  );

  const queue: QueueItem[] = [];
  const deferredByBudget: QueueItem[] = [];
  let left = budgetMinutes;
  for (const item of sorted) {
    if (item.minutes <= left) {
      queue.push(item);
      left -= item.minutes;
    } else {
      deferredByBudget.push(item);
    }
  }

  const topTier = sorted[0] ? TIER[sorted[0].kind] : 0;
  const due_tomorrow_warning = sorted.some((i) => TIER[i.kind] > topTier && hoursLeft(i) <= 24);
  return { queue, deferredByBudget, due_tomorrow_warning };
}
