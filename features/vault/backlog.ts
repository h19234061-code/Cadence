import { UNASSIGNED, type IndexEntry } from "./types";

export const SOFT_CAP = 5;
export const HARD_CAP = 15;
const STALE_MS = 7 * 86_400_000;

export function checkBacklog(entries: IndexEntry[], now: Date = new Date()) {
  const waiting = entries.filter((e) => e.classId === UNASSIGNED && !e.removed);
  return {
    count: waiting.length,
    warn: waiting.length >= SOFT_CAP,
    roomLeft: Math.max(0, HARD_CAP - waiting.length),
    needsReviewIds: waiting
      .filter((e) => now.getTime() - Date.parse(e.createdAt) > STALE_MS)
      .map((e) => e.fileId),
  };
}
