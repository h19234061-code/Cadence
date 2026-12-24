import type { VaultFile } from "./types";

const GAPS_DAYS = [2, 7, 21];
type Drilled = Pick<VaultFile, "lastDrilledAt" | "drillStreak">;

/** Passed drills on separate days lengthen the gap. A miss starts over. */
export function nextDrillStreak(file: Drilled, passed: boolean, now: Date = new Date()): number {
  if (!passed) return 0;
  const streak = file.drillStreak ?? 0;
  const sameDay = file.lastDrilledAt && new Date(file.lastDrilledAt).toDateString() === now.toDateString();
  return sameDay && streak > 0 ? streak : streak + 1;
}

/** True when a drilled file is ready for another look. */
export function isReviewDue(file: Drilled, now: Date = new Date()): boolean {
  if (!file.lastDrilledAt) return false;
  const passes = file.drillStreak ?? 0;
  const gap = passes === 0 ? 1 : GAPS_DAYS[Math.min(passes, GAPS_DAYS.length) - 1];
  return now.getTime() - Date.parse(file.lastDrilledAt) >= gap * 86_400_000;
}
