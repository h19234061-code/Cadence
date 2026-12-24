import { signInForGoogleSync } from "@/lib/firebase";
import {
  createDeadlineWithSchedule,
  type CourseRecord,
  type DeadlineRecord,
  type StudyTaskRecord,
  type WeaknessLogRecord,
} from "@/lib/firestore";
import type { GemName } from "@/lib/gems";
import { classifyTitle } from "@/lib/classify";
import { pickCourseColor } from "@/lib/courseColors";
import { currentSchoolYear } from "@/lib/schoolYear";
import { toCalendarDate, type StudyProfile } from "@/lib/scheduler";
import { fetchSyncPreferences } from "@/lib/settings";
import { fetchAnnouncements } from "@/features/vault/announcements";
import { extractSchedule } from "@/features/vault/dates";
import { saveVaultItems } from "@/features/vault/repository";
import { suggestMaterialRole } from "@/features/vault/roles";
import { stripVisuals } from "@/features/vault/text";
import type { VaultDraft } from "@/features/vault/types";

const CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";
const CLASSROOM_API_BASE = "https://classroom.googleapis.com/v1";

/** Undated Classroom items older than this are ignored so old coursework doesn't flood the queue. */
const UNDATED_MAX_AGE_DAYS = 90;

/** An error whose message is already written for the student, so the UI can show it as is. */
export class GoogleSyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleSyncError";
  }
}

export interface GoogleSyncInput {
  uid: string;
  loginHint?: string | null;
  today: string;
  courses: CourseRecord[];
  deadlines: DeadlineRecord[];
  tasks: StudyTaskRecord[];
  weaknessLogs: WeaknessLogRecord[];
  profile?: StudyProfile;
}

export interface GoogleSyncResult {
  courses: CourseRecord[];
  deadlines: DeadlineRecord[];
  tasks: StudyTaskRecord[];
  importedCount: number;
  tbdImportedCount: number;
  vaultNote?: string;
}

// ---------------------------------------------------------------- filtering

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
function mentionsOldSchoolYear(lower: string, now: Date = new Date()): boolean {
  const schoolYearStart = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  const years = (lower.match(/\b20\d{2}\b/g) ?? []).map(Number);
  return years.some((year) => year < schoolYearStart);
}

function shouldSkipName(text: string, extraKeywords: string[] = []): boolean {
  const lower = text.toLowerCase();
  return (
    SKIP_KEYWORDS.some((word) => lower.includes(word)) ||
    PERSONAL_SKIP_KEYWORDS.some((word) => lower.includes(word)) ||
    extraKeywords.some((word) => lower.includes(word)) ||
    mentionsOldSchoolYear(lower)
  );
}

// -------------------------------------------------------------------- errors

/** True when Cadence was opened from the iPhone/Android Home Screen instead of the browser. */
function isStandaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
}

function describeAuthError(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";
  const popupProblem = [
    "auth/popup-blocked",
    "auth/popup-closed-by-user",
    "auth/cancelled-popup-request",
    "auth/operation-not-supported-in-this-environment",
    "auth/web-storage-unsupported",
  ].includes(code);
  if (popupProblem && isStandaloneApp()) {
    return "Google can't open its sign-in window from the Home Screen app on some phones. Open Cadence in Safari, tap Sync there, then come back here.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "The Google window closed before it finished. Tap Sync and try again.";
  }
  if (code === "auth/popup-blocked") {
    return "Your browser blocked the Google window. Allow pop-ups for this site, then tap Sync again.";
  }
  if (code === "auth/network-request-failed") {
    return "Can't reach Google. Check your connection and try again.";
  }
  console.error(err);
  return "Couldn't connect to Google. Please try again.";
}

function describeApiFailure(status: number, service: string): string {
  if (status === 401) {
    return "Google rejected the sign-in. Tap Sync again.";
  }
  if (status === 403) {
    return `${service} access was blocked. Tap Sync and allow access when Google asks. If it keeps happening, the ${service} API may need to be turned on for this project.`;
  }
  return `${service} returned an error (${status}). Please try again in a minute.`;
}

async function googleGet(url: string, token: string): Promise<Response> {
  return fetch(url, { headers: { Authorization: `Bearer ${token}` } });
}

// ----------------------------------------------------------------- classroom

/** IDs of coursework in this class that the student already turned in. */
async function fetchTurnedInIds(classroomCourseId: string, token: string): Promise<Set<string>> {
  try {
    const res = await googleGet(
      `${CLASSROOM_API_BASE}/courses/${encodeURIComponent(
        classroomCourseId
      )}/courseWork/-/studentSubmissions?userId=me`,
      token
    );
    if (!res.ok) return new Set();
    const data = (await res.json()) as {
      studentSubmissions?: Array<{ courseWorkId?: string; state?: string }>;
    };
    return new Set(
      (data.studentSubmissions ?? [])
        .filter((s) => s.state === "TURNED_IN" || s.state === "RETURNED")
        .map((s) => s.courseWorkId ?? "")
        .filter(Boolean)
    );
  } catch {
    return new Set();
  }
}

// ---------------------------------------------------------------------- sync

/**
 * Pulls upcoming Google Calendar events (next 30 days) and Google Classroom coursework,
 * creates deadlines (with a backward study plan when dated), and skips anything already imported.
 */
export async function syncGoogleCalendarAndClassroom(
  input: GoogleSyncInput
): Promise<GoogleSyncResult> {
  const { uid, loginHint, today, courses, deadlines, tasks, weaknessLogs, profile } = input;

  // The sign-in window must open straight from the tap, so this is the first await.
  let token: string | null;
  try {
    const auth = await signInForGoogleSync(loginHint ?? undefined);
    if (auth.userCredential.user.uid !== uid) {
      throw new GoogleSyncError(
        "That was a different Google account. Sync with the same account you use for Cadence."
      );
    }
    token = auth.accessToken;
  } catch (err) {
    if (err instanceof GoogleSyncError) throw err;
    throw new GoogleSyncError(describeAuthError(err));
  }
  if (!token) {
    throw new GoogleSyncError(
      "Google didn't give Cadence access. Tap Sync again and allow calendar access."
    );
  }

  // The person's own "skip these" words and the items they deleted before.
  let userKeywords: string[] = [];
  let ignoredIds = new Set<string>();
  try {
    const prefs = await fetchSyncPreferences(uid);
    userKeywords = prefs.ignore_keywords.map((word) => word.toLowerCase());
    ignoredIds = new Set(prefs.ignored_event_ids);
  } catch {
    // Without preferences the sync still runs with the default filters.
  }

  const listRes = await googleGet(`${CALENDAR_API_BASE}/users/me/calendarList`, token);
  if (!listRes.ok) {
    throw new GoogleSyncError(describeApiFailure(listRes.status, "Google Calendar"));
  }
  const listData = (await listRes.json()) as {
    items?: Array<{ id?: string; summary?: string }>;
  };
  const calendars = listData.items ?? [];

  const nowIso = new Date().toISOString();
  const thirtyDaysLater = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const vaultDrafts: VaultDraft[] = [];
  let vaultNote = "";
  let importedCount = 0;
  let tbdImportedCount = 0;
  const nextDeadlines = [...deadlines];
  const nextCourses = [...courses];
  let nextTasks = [...tasks];

  const ensureCourse = (
    rawCourseName: string,
    recommendedGem: GemName
  ): { course: CourseRecord; isNew: boolean } => {
    const cleanName = rawCourseName.split(" - ")[0].trim() || "Google Classroom";
    const found = nextCourses.find((c) => c.name.toLowerCase() === cleanName.toLowerCase());
    if (found) return { course: found, isNew: false };
    const stamp = new Date().toISOString();
    const createdCourse: CourseRecord = {
      id: `course_gcal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      color: pickCourseColor(nextCourses.length),
      active_school_year: currentSchoolYear(),
      recommended_gem: recommendedGem,
      created_at: stamp,
      updated_at: stamp,
    };
    nextCourses.push(createdCourse);
    return { course: createdCourse, isNew: true };
  };

  // 1. Dated events from every calendar
  for (const cal of calendars) {
    const calId = cal.id;
    const calSummary = (cal.summary ?? "").trim();
    if (!calId || shouldSkipName(calSummary, userKeywords)) continue;

    const eventsRes = await googleGet(
      `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(
        calId
      )}/events?timeMin=${encodeURIComponent(nowIso)}&timeMax=${encodeURIComponent(
        thirtyDaysLater
      )}&singleEvents=true&orderBy=startTime`,
      token
    );
    if (!eventsRes.ok) continue;

    const eventsData = (await eventsRes.json()) as {
      items?: Array<{
        id?: string;
        summary?: string;
        recurringEventId?: string;
        start?: { dateTime?: string; date?: string };
      }>;
    };

    for (const ev of eventsData.items ?? []) {
      const summary = (ev.summary ?? "").trim();
      if (!summary || shouldSkipName(summary, userKeywords)) continue;

      const startStr = ev.start?.dateTime ?? ev.start?.date;
      if (!startStr) continue;
      const dueDate = toCalendarDate(new Date(startStr));
      if (dueDate < today) continue;

      const lower = summary.toLowerCase();
      const eventId = ev.id;
      if (
        (ev.id && ignoredIds.has(ev.id)) ||
        (ev.recurringEventId && ignoredIds.has(ev.recurringEventId))
      ) {
        continue;
      }
      const alreadyExists = nextDeadlines.some(
        (d) =>
          (eventId && d.google_event_id === eventId) ||
          (d.title.toLowerCase() === lower && d.due_date === dueDate)
      );
      if (alreadyExists) continue;

      const { type, recommendedGem } = classifyTitle(lower, calSummary.toLowerCase());
      const { course, isNew } = ensureCourse(calSummary, recommendedGem);

      const created = await createDeadlineWithSchedule({
        uid,
        course,
        isNewCourse: isNew,
        deadlineTitle: summary,
        deadlineType: type,
        dueDate,
        isTbd: false,
        googleEventId: eventId,
        recommendedGem,
        existingDeadlines: nextDeadlines,
        existingTasks: nextTasks,
        weaknessLogs,
          today,
          profile,
        });

      nextDeadlines.push(created.deadline);
      nextTasks = created.tasks;
      importedCount += 1;
    }
  }

  // 2. Google Classroom coursework (undated items go to the "No date yet" list)
  const coursesRes = await googleGet(`${CLASSROOM_API_BASE}/courses?courseStates=ACTIVE`, token);
  if (coursesRes.ok) {
    const coursesData = (await coursesRes.json()) as {
      courses?: Array<{ id?: string; name?: string }>;
    };

    for (const gc of coursesData.courses ?? []) {
      const gcId = gc.id;
      const gcName = (gc.name ?? "").trim();
      if (!gcId || shouldSkipName(gcName, userKeywords)) continue;

      const posts = await fetchAnnouncements(gcId, token);
      if (posts.status === "scope_missing") vaultNote = " Announcements need permission: sync again and allow it.";
      if (posts.status === "error") vaultNote = " Some announcements couldn't load: sync again to retry.";
      const className = gcName.split(" - ")[0].trim().toLowerCase();
      const classId = nextCourses.find((c) => c.name.toLowerCase() === className)?.id ?? null;
      for (const post of posts.items) {
        const clean = stripVisuals([post.text], post.title);
        vaultDrafts.push({
          title: post.title, text: clean.text, classId, topic: "announcements",
          sourceType: "announcement", materialRole: suggestMaterialRole(post.title),
          visualRefs: clean.visualRefs, schedule: extractSchedule(post.text), scope: "",
          externalSourceId: `classroom-announcement:${gcId}:${post.id}`,
        });
      }

      const cwRes = await googleGet(
        `${CLASSROOM_API_BASE}/courses/${encodeURIComponent(gcId)}/courseWork?courseWorkStates=PUBLISHED`,
        token
      );
      if (!cwRes.ok) continue;

      const cwData = (await cwRes.json()) as {
        courseWork?: Array<{
          id?: string;
          title?: string;
          creationTime?: string;
          dueDate?: { year?: number; month?: number; day?: number };
        }>;
      };
      const items = cwData.courseWork ?? [];
      if (items.length === 0) continue;

      const turnedIn = await fetchTurnedInIds(gcId, token);

      for (const cw of items) {
        const cwTitle = (cw.title ?? "").trim();
        if (!cwTitle || shouldSkipName(cwTitle, userKeywords)) continue;
        if (cw.id && turnedIn.has(cw.id)) continue; // already handed in

        const lower = cwTitle.toLowerCase();
        const cwEventId = cw.id ? `gcw_${cw.id}` : undefined;
        if (cwEventId && ignoredIds.has(cwEventId)) continue;
        const hasDate = Boolean(cw.dueDate?.year && cw.dueDate?.month && cw.dueDate?.day);
        const dueDate = hasDate
          ? `${cw.dueDate!.year}-${String(cw.dueDate!.month).padStart(2, "0")}-${String(
              cw.dueDate!.day
            ).padStart(2, "0")}`
          : "";

        if (hasDate && dueDate < today) continue;

        if (!hasDate && cw.creationTime) {
          const ageDays = (Date.now() - new Date(cw.creationTime).getTime()) / 86_400_000;
          if (ageDays > UNDATED_MAX_AGE_DAYS) continue;
        }

        const alreadyExists = nextDeadlines.some(
          (d) =>
            (cwEventId && d.google_event_id === cwEventId) ||
            (d.title.toLowerCase() === lower && (d.due_date || "") === dueDate)
        );
        if (alreadyExists) continue;

        const { type, recommendedGem } = classifyTitle(lower, gcName.toLowerCase());
        const { course, isNew } = ensureCourse(gcName, recommendedGem);

        const created = await createDeadlineWithSchedule({
          uid,
          course,
          isNewCourse: isNew,
          deadlineTitle: cwTitle,
          deadlineType: type,
          dueDate,
          isTbd: !hasDate,
          googleEventId: cwEventId,
          recommendedGem,
          existingDeadlines: nextDeadlines,
          existingTasks: nextTasks,
          weaknessLogs,
          today,
          profile,
        });

        nextDeadlines.push(created.deadline);
        nextTasks = created.tasks;
        if (hasDate) {
          importedCount += 1;
        } else {
          tbdImportedCount += 1;
        }
      }
    }
  }

  if (vaultDrafts.length) {
    const saved = await saveVaultItems(uid, vaultDrafts);
    if (!saved.ok) vaultNote = " Announcements weren't saved to the vault: sync again to retry.";
    else if (saved.value.blockedByBacklog) vaultNote = " No Class is full: triage it in the Vault, then sync again.";
  }

  return {
    vaultNote,
    courses: nextCourses,
    deadlines: nextDeadlines,
    tasks: nextTasks,
    importedCount,
    tbdImportedCount,
  };
}

/** One-line summary of what a sync did, for the status banner. */
export function describeSyncResult(result: GoogleSyncResult): string {
  const parts: string[] = [];
  if (result.importedCount > 0) {
    parts.push(
      `${result.importedCount} new deadline${result.importedCount === 1 ? "" : "s"}`
    );
  }
  if (result.tbdImportedCount > 0) {
    parts.push(`${result.tbdImportedCount} without a date`);
  }
  const summary = parts.length > 0
    ? `Synced ${parts.join(" and ")}. Your plan is updated.`
    : "Already up to date.";
  return summary + (result.vaultNote ?? "");
}
