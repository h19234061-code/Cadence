import type { GemName } from "@/lib/gems";
import type { DeadlineType } from "@/lib/scheduler";

/**
 * Works out what kind of deadline something is from its title (and class name), no matter
 * which school app it came from. Midterms count as finals: both are big exams that get the
 * long preparation window and the 14- and 30-day recall sessions.
 */

// ----------------------------------------------------------------- skipping

const SKIP_KEYWORDS = [
  "holiday",
  "contacts",
  "birthday",
  "reminders",
  "no school",
  "break",
  "office hours",
  "zoom",
  "advisory",
  "slot booking",
];

// Specific to the original author's school calendars. Edit or remove these for your own.
const PERSONAL_SKIP_KEYWORDS = ["9a", "6th", "idp"];

/** True when the text names a school year that has already passed (e.g. "2025-2026" in late 2026). */
export function mentionsOldSchoolYear(lower: string, now: Date = new Date()): boolean {
  const schoolYearStart = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  const years = (lower.match(/\b20\d{2}\b/g) ?? []).map(Number);
  return years.some((year) => year < schoolYearStart);
}

/** Whole-word (or whole-phrase) match, so "9a" doesn't hit "9am" and "6th" doesn't hit "16th". */
function containsWord(text: string, word: string, allowPlural = false): boolean {
  const escaped = word.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  const ending = allowPlural ? "(?:'s|’s|s)?" : "";
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}${ending}(?![\\p{L}\\p{N}])`, "u").test(
    text.toLowerCase()
  );
}

/** The person's own skip words from Settings. */
export function matchesIgnoreWord(text: string, words: string[]): boolean {
  return words.some((word) => containsWord(text, word));
}

/** Built-in and personal skip words. For calendars, calendar events and class names only. */
export function shouldSkipName(text: string, extraKeywords: string[] = []): boolean {
  return (
    [...SKIP_KEYWORDS, ...PERSONAL_SKIP_KEYWORDS].some((word) => containsWord(text, word, true)) ||
    matchesIgnoreWord(text, extraKeywords)
  );
}

// ----------------------------------------------------------- classification

// "midterm", "mid-term", "mid term" (and the French/Spanish words for it)
const MIDTERM = /\bmid[\s-]?terms?\b|\bpartiel\b|\bparcial\b/i;
const FINAL = /\bfinals?\b/i;
// "Semester 1 Exam", "End of Semester1 Exam", "Mid-year examination", "End of year exam"
const SEMESTER_EXAM =
  /\b(?:semester|term|mid[\s-]?year|end[\s-]of[\s-](?:the[\s-])?year)\s*(?:[12]|i{1,2})?\s*(?:exams?|examinations?)\b/i;
const EXAM_WORD = /\b(exams?|examination|examen|tests?)\b/i;
const QUIZ = /\bquiz(?:zes)?\b/i;
const PROJECT_WORD =
  /\b(project|paper|essay|presentation|portfolio|capstone|report|thesis|proposal)\b/i;
const ASSIGNMENT_WORD = /\b(assignment|homework|hw\d*|problem sets?|pset|worksheet)\b/i;
const LAB = /\blab\b/i;

/** True when the title contains a word that tells us what kind of deadline it is. */
function isRecognizable(title: string): boolean {
  return (
    MIDTERM.test(title) ||
    FINAL.test(title) ||
    EXAM_WORD.test(title) ||
    QUIZ.test(title) ||
    PROJECT_WORD.test(title) ||
    ASSIGNMENT_WORD.test(title) ||
    LAB.test(title)
  );
}

function typeFromTitle(title: string): DeadlineType {
  const hasExamWord = EXAM_WORD.test(title);
  // "Final project", "Midterm paper": the thing handed in, not an exam.
  if (PROJECT_WORD.test(title) && !hasExamWord) return "PROJECT";
  // "Final assignment", "Midterm homework"
  if (ASSIGNMENT_WORD.test(title) && !hasExamWord && !QUIZ.test(title)) return "ASSIGNMENT";
  // Midterms and finals are the big exams.
  if (MIDTERM.test(title) || FINAL.test(title) || SEMESTER_EXAM.test(title)) return "FINAL";
  if (hasExamWord) return "EXAM";
  if (QUIZ.test(title)) return "QUIZ";
  if (LAB.test(title)) return "PROJECT";
  return "ASSIGNMENT";
}

/** The type a title suggests, or null when nothing in it is recognizable (so forms can leave it alone). */
export function suggestTypeFromTitle(title: string): DeadlineType | null {
  return isRecognizable(title) ? typeFromTitle(title) : null;
}

/** Looks like schoolwork rather than a social event or a lecture slot. */
export function looksAcademic(title: string): boolean {
  return isRecognizable(title) || /\b(due|submission|submit|deliverable)\b/i.test(title);
}

const STUDY_GUIDE =
  /\b(?:(?:study|revision|review)[\s-]*(?:guides?|sheets?|pack(?:et)?s?)|(?:mid[\s-]?term|final|exam|test)s?[\s-]+(?:review|revision))\b/i;

/** The only class posts that go into the study queue. Everything else belongs in the Vault. */
export function isStudyGuide(title: string): boolean {
  return STUDY_GUIDE.test(title.replace(/_/g, " "));
}

export function pickSubjectGem(text: string): GemName | null {
  // Matches the start of a word (so "mathematics" and "statistics" count) and, for a few roots,
  // the middle of one ("macroeconomics", "biochemistry", "biophysics").
  if (/\b(math|calc|algebra|geometr|trig|statist|stats\b|probabilit|discrete)/.test(text)) {
    return "Math Boss Tutor";
  }
  if (/(chem|phys|\bscience|\bbio)/.test(text)) {
    return "Science Mastery Tutor";
  }
  if (/(econ|\bbusiness|\baccounting|\bfinance|\bmarketing|\bmanagement)/.test(text)) {
    return "Econ & Business Strategist";
  }
  if (/\b(english|literature|writing|essay|composition|rhetoric)/.test(text)) {
    return "English & Writing Coach";
  }
  return null;
}

export function classifyTitle(
  lowerTitle: string,
  lowerCourse: string
): { type: DeadlineType; recommendedGem: GemName } {
  const type = typeFromTitle(lowerTitle);
  if (type === "PROJECT") {
    return { type, recommendedGem: "Project & Assignment Architect" };
  }
  const subjectGem = pickSubjectGem(`${lowerTitle} ${lowerCourse}`);
  if (type === "ASSIGNMENT") {
    return { type, recommendedGem: subjectGem ?? "Project & Assignment Architect" };
  }
  return { type, recommendedGem: subjectGem ?? "Concept Explorer" };
}
