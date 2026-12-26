import type { ParsedSchedule } from "./types";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(?:\\s*,?\\s*(20\\d{2}))?";

interface Found { day: number; month: number; year: number | null; unsure: boolean }

export function findDates(text: string): Found[] {
  const found: Found[] = [];
  const collect = (source: string, read: (m: RegExpMatchArray) => Found) => {
    for (const match of text.matchAll(new RegExp(source, "gi"))) found.push(read(match));
  };
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  const year = (value: string | undefined) => (value ? Number(value) : null);
  collect(`\\b${MONTH}\\s*${DAY}(?!\\d)${YEAR}`, (m) => ({ month: month(m[1]), day: Number(m[2]), year: year(m[3]), unsure: false }));
  collect(`\\b${DAY}\\s+(?:of\\s+)?${MONTH}(?![a-z])(?!\\s*\\d{1,2}(?!\\d))${YEAR}`, (m) => ({ day: Number(m[1]), month: month(m[2]), year: year(m[3]), unsure: false }));
  collect("\\b(20\\d{2})-(\\d{2})-(\\d{2})\\b", (m) => ({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]), unsure: false }));
  // Day first. 03/04 could be read either way, so it is flagged.
  collect("\\b(\\d{1,2})/(\\d{1,2})/(20\\d{2})\\b", (m) => {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const swapped = b > 12;
    return { day: swapped ? b : a, month: swapped ? a : b, year: Number(m[3]), unsure: a <= 12 && b <= 12 && a !== b };
  });
  return found;
}

function findTimes(text: string): string[] {
  const times: string[] = [];
  const pattern = /(?<![\d:])(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b\.?|(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/gi;
  for (const m of text.matchAll(pattern)) {
    let hour = Number(m[1] ?? m[4]);
    const minute = Number(m[2] ?? m[5] ?? 0);
    if (m[3]) {
      if (hour < 1 || hour > 12 || minute > 59) continue;
      hour = (hour % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
    }
    times.push(`${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
  }
  return times;
}

export function extractSchedule(text: string, now: Date = new Date()): ParsedSchedule {
  const dates = findDates(text);
  const [startTime = null, endTime = null] = findTimes(text);
  const first = dates[0];
  if (!first) return { date: null, startTime, endTime, status: "needs_review" };

  let year = first.year ?? now.getFullYear();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (first.year === null && new Date(year, first.month - 1, first.day) < today) year += 1;
  const check = new Date(year, first.month - 1, first.day);
  const valid = check.getMonth() === first.month - 1 && check.getDate() === first.day;
  const date = valid ? `${year}-${String(first.month).padStart(2, "0")}-${String(first.day).padStart(2, "0")}` : null;
  const unsure = !valid || first.unsure || first.year === null || dates.length > 1;
  return { date, startTime, endTime, status: unsure ? "needs_review" : "parsed" };
}
