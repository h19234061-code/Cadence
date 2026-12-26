import { isStudyGuide } from "@/lib/classify";
import { extractSchedule, findDates } from "@/features/vault/dates";

/** An exam mentioned in an announcement. An empty dueDate means no date could be read. */
export interface ExamMention {
  eventId: string;
  title: string;
  dueDate: string;
  courseName: string;
  /** One kind of exam and one clear date, so it can be added without asking. */
  sure: boolean;
}

interface Post {
  id: string;
  title: string;
  text: string;
  updateTime: string;
}

interface Existing {
  course_id: string;
  title: string;
  type: string;
  due_date?: string;
  google_event_id?: string;
}

const KINDS: Array<[string, RegExp]> = [
  ["Midterm", /\bmid[\s-]?terms?\b/i],
  ["Final exam", /\bfinals\b|\bfinal\s+(?:exam|test)/i],
  ["Quiz", /\bquiz(?:zes)?\b/i],
  ["Exam", /\bexams?\b/i],
  ["Test", /\btests?\b/i],
];
/** Without a date, these read as news about an exam already sat. */
const AFTERMATH = /\b(grades?|graded|marks?|results?|solutions?|corrected)\b/i;
/** Changes and denials need a person to read them. */
const DOUBTFUL = /\b(cancel\w*|postpone\w*|resched\w*|moved|instead|no (?:more )?(?:quiz|test|exam|midterm|final))\b/i;
const UNDATED_MAX_AGE_MS = 30 * 86_400_000;

/**
 * Exams that announcements mention and the plan doesn't have yet. These are only
 * suggestions: a post can hold several dates, so the person confirms each one.
 */
export function examMentions(params: {
  classes: Array<{ courseName: string; posts: Post[] }>;
  courses: Array<{ id: string; name: string }>;
  deadlines: Existing[];
  ignoredIds: Set<string>;
  today: string;
}): ExamMention[] {
  const found = new Map<string, ExamMention>();
  for (const { courseName, posts } of params.classes) {
    const name = courseName.split(" - ")[0].trim();
    const courseId = params.courses.find((c) => c.name.toLowerCase() === name.toLowerCase())?.id;
    for (const post of posts) {
      const eventId = `gca_${post.id}`;
      // Study guide posts are already planned.
      if (params.ignoredIds.has(eventId) || isStudyGuide(post.title)) continue;
      if (params.deadlines.some((d) => d.google_event_id === eventId)) continue;
      const kind = KINDS.find(([, pattern]) => pattern.test(post.text));
      if (!kind) continue;
      const [label, pattern] = kind;

      const posted = new Date(post.updateTime || `${params.today}T00:00:00`);
      const dueDate = extractSchedule(post.text, posted).date ?? "";
      if (dueDate && dueDate < params.today) continue;
      const age = new Date(`${params.today}T00:00:00`).getTime() - posted.getTime();
      if (!dueDate && (age > UNDATED_MAX_AGE_MS || AFTERMATH.test(post.text))) continue;

      const planned = params.deadlines.some(
        (d) =>
          d.course_id === courseId &&
          (!d.due_date || d.due_date >= params.today) &&
          (pattern.test(d.title)
            ? !dueDate || !d.due_date || d.due_date === dueDate
            : d.due_date === dueDate && ["EXAM", "FINAL", "QUIZ"].includes(d.type))
      );
      if (planned) continue;
      const kinds = KINDS.filter(([, p]) => p.test(post.text)).length;
      const dates = findDates(post.text);
      const sure =
        dueDate !== "" &&
        kinds === 1 &&
        dates.length === 1 &&
        !dates[0].unsure &&
        !DOUBTFUL.test(post.text) &&
        !AFTERMATH.test(post.text);
      // A later post about the same exam replaces the earlier one.
      found.set(`${name}|${label}|${dueDate}`, {
        eventId,
        title: `${name} ${label}`,
        dueDate,
        courseName,
        sure,
      });
    }
  }
  // A dated mention beats an undated one for the same exam.
  return [...found.entries()]
    .filter(([key, m]) => m.dueDate || ![...found.keys()].some((k) => k !== key && k.startsWith(key)))
    .map(([, m]) => m);
}
