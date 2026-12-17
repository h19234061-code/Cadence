/** "2026-2027" from August 2026 through July 2027, and so on. */
export function currentSchoolYear(now: Date = new Date()): string {
  const year = now.getFullYear();
  return now.getMonth() >= 6 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}
