import { signInForGoogleSync } from "@/lib/firebase";
import {
  createDeadlineWithSchedule,
  fetchDashboardSnapshot,
  saveCourse,
  scheduleTbdDeadline,
  syncScheduleChanges,
  type CourseRecord,
  type DeadlineRecord,
  type StudyTaskRecord,
  type WeaknessLogRecord,
} from "@/lib/firestore";
import {
  classifyTitle,
  isStudyGuide,
  looksAcademic,
  matchesIgnoreWord,
  mentionsOldSchoolYear,
  pickSubjectGem,
  shouldSkipName,
} from "@/lib/classify";
import { pickCourseColor } from "@/lib/courseColors";
import { currentSchoolYear } from "@/lib/schoolYear";
import { rescheduleDeadline, toCalendarDate, type ScheduleWarning, type StudyProfile } from "@/lib/scheduler";
import { fetchSyncPreferences, saveClassroomClasses } from "@/lib/settings";
import { classPost, matchStudyGuides } from "@/lib/studyGuideMatch";
import { fetchAnnouncements } from "@/features/vault/announcements";
import { extractSchedule } from "@/features/vault/dates";
import { examMentions } from "@/lib/examAnnouncements";
import { saveVaultItems } from "@/features/vault/repository";
import { suggestMaterialRole } from "@/features/vault/roles";
import { stripVisuals } from "@/features/vault/text";
import type { VaultDraft } from "@/features/vault/types";

const CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";
const CLASSROOM_API_BASE = "https://classroom.googleapis.com/v1";

/** Undated Classroom items older than this are ignored so old coursework doesn't flood the queue. */
const UNDATED_MAX_AGE_DAYS = 90;
/** New calendar events are imported this far ahead. */
const IMPORT_WINDOW_DAYS = 30;
/** Events are read this far ahead, so one that was pushed back still updates its deadline. */
const UPDATE_WINDOW_DAYS = 180;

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
  updatedCount: number;
  /** Calendar events that don't look like schoolwork, for the person to pick from. */
  picks: CalendarPick[];
  vaultNote?: string;
  /** Finishes later with a sentence for the banner. */
  studyGuides?: Promise<string>;
  /** Calendars and classes that didn't load this time. */
  failedSources?: string[];
  /** Sessions the planner couldn't fit. */
  warnings?: ScheduleWarning[];
  /** Handed in on Classroom, but still with sessions to do. */
  turnedIn?: DeadlineRecord[];
}

export interface CalendarPick {
  eventId: string;
  /** The repeating series, or the event itself. "Never show" ignores this. */
  seriesId: string;
  title: string;
  dueDate: string;
  calendarName: string;
  /** Read from an announcement, so the date needs checking. */
  fromPost?: boolean;
}

/** Something Google returned. An empty dueDate means Classroom gave no date. */
interface Candidate {
  eventId?: string;
  seriesId?: string;
  title: string;
  dueDate: string;
  courseName: string;
  skipped: boolean;
  /** A Classroom material or announcement: planned like an assignment, whatever its title says. */
  isPost?: boolean;
}

type PlanState = Pick<GoogleSyncInput, "courses" | "deadlines" | "tasks"> & { warnings?: ScheduleWarning[] };
type PlanContext = Pick<GoogleSyncInput, "uid" | "today" | "weaknessLogs" | "profile">;

function findExisting(
  deadlines: DeadlineRecord[],
  courses: CourseRecord[],
  item: { eventId?: string; title: string; dueDate: string; courseName: string; isPost?: boolean }
): DeadlineRecord | undefined {
  const lower = item.title.toLowerCase();
  const courseId = courses.find((course) => course.name.trim().toLowerCase() === item.courseName.trim().toLowerCase())?.id;
  return deadlines.find(
    (d) =>
      (item.eventId && d.google_event_id === item.eventId) ||
      // Title/date is only a fallback within the same known class. Never merge coursework
      // from two different Classroom classes just because the teacher reused a title.
      (Boolean(courseId) &&
        d.course_id === courseId &&
        !(item.isPost && /^gc[wma]_/.test(d.google_event_id ?? "")) &&
        d.title.toLowerCase() === lower &&
        ((d.due_date || "") === item.dueDate || d.google_due_date === item.dueDate))
  );
}

/** Finds the class by name, or adds it to the list. The caller saves a new one. */
function ensureCourse(
  state: PlanState,
  courseName: string,
  recommendedGem: CourseRecord["recommended_gem"]
): { course: CourseRecord; isNewCourse: boolean } {
  const cleanName = courseName.trim() || "Google Classroom";
  const found = state.courses.find((c) => c.name.toLowerCase() === cleanName.toLowerCase());
  if (found) return { course: found, isNewCourse: false };
  const stamp = new Date().toISOString();
  const course: CourseRecord = {
    id: `course_gcal_${encodeURIComponent(cleanName.toLowerCase()).replace(/[^\w-]/g, "")}`,
    name: cleanName,
    color: pickCourseColor(state.courses.length),
    active_school_year: currentSchoolYear(),
    recommended_gem: recommendedGem,
    created_at: stamp,
    updated_at: stamp,
  };
  state.courses = [...state.courses, course];
  return { course, isNewCourse: true };
}

/** Creates the class if needed, then the deadline and its study plan. */
async function addDeadline(
  context: PlanContext,
  state: PlanState,
  item: Omit<Candidate, "skipped">
): Promise<void> {
  const classified = classifyTitle(item.title.toLowerCase(), item.courseName.toLowerCase());
  const type = item.isPost ? "ASSIGNMENT" : classified.type;
  const recommendedGem = item.isPost
    ? (pickSubjectGem(`${item.title} ${item.courseName}`.toLowerCase()) ??
      "Project & Assignment Architect")
    : classified.recommendedGem;
  const { course, isNewCourse } = ensureCourse(state, item.courseName, recommendedGem);

  const created = await createDeadlineWithSchedule({
    ...context,
    course,
    isNewCourse,
    deadlineTitle: item.title,
    deadlineType: type,
    dueDate: item.dueDate,
    isTbd: !item.dueDate,
    googleEventId: item.eventId,
    googleDueDate: item.dueDate || undefined,
    recommendedGem,
    existingDeadlines: state.deadlines,
    existingTasks: state.tasks,
  });
  state.deadlines = [...state.deadlines, created.deadline];
  state.tasks = created.tasks;
  state.warnings = [...(state.warnings ?? []), ...(created.warnings ?? [])];
}

/** Takes the saved copy of each session, so one ticked while the sync ran stays ticked. */
async function withSavedChanges(uid: string, tasks: StudyTaskRecord[]): Promise<StudyTaskRecord[]> {
  const saved = new Map((await fetchDashboardSnapshot(uid)).tasks.map((t) => [t.id, t]));
  return tasks.map((t) => saved.get(t.id) ?? t);
}

/** Applies Google's date to an imported deadline. Returns true when the date changed. */
async function applyGoogleDate(
  context: PlanContext,
  state: PlanState,
  existing: DeadlineRecord,
  googleDate: string
): Promise<boolean> {
  // Google hasn't moved it, so a date you changed inside Cadence stays.
  if (existing.google_due_date === googleDate) return false;
  state.tasks = await withSavedChanges(context.uid, state.tasks);

  const updated: DeadlineRecord = {
    ...existing,
    due_date: googleDate,
    google_due_date: googleDate,
    is_tbd: false,
    updated_at: new Date().toISOString(),
  };
  const deadlines = state.deadlines.map((d) => (d.id === existing.id ? updated : d));

  if (!existing.due_date) {
    const scheduled = await scheduleTbdDeadline({
      ...context,
      deadline: { ...existing, google_due_date: googleDate },
      newDueDate: googleDate,
      existingDeadlines: state.deadlines,
      existingTasks: state.tasks,
    });
    state.tasks = scheduled.tasks;
    state.warnings = [...(state.warnings ?? []), ...(scheduled.warnings ?? [])];
    state.deadlines = deadlines;
    return true;
  }

  const moved = existing.due_date !== googleDate;
  const rebuilt = moved
    ? rescheduleDeadline(existing, updated, state.tasks, {
        ...context,
        deadlines: deadlines.filter((d) => !d.is_tbd && Boolean(d.due_date)),
      })
    : undefined;
  const nextTasks = rebuilt?.tasks ?? state.tasks;
  state.warnings = [...(state.warnings ?? []), ...(rebuilt?.warnings ?? [])];
  state.tasks = await syncScheduleChanges({
    uid: context.uid,
    previousTaskIds: state.tasks.map((t) => t.id),
    previousTasks: state.tasks,
    nextTasks,
    updatedDeadline: updated,
  });
  state.deadlines = deadlines;
  return moved;
}

/** Adds the calendar events the person picked from the review list. */
export async function importCalendarPicks(
  input: PlanContext & PlanState,
  picks: CalendarPick[]
): Promise<PlanState> {
  const { courses: _c, deadlines: _d, tasks: _t, ...context } = input;
  void [_c, _d, _t];
  // Saved data, not the screen, so a retry can't add the same item twice.
  const { courses, deadlines, tasks } = await fetchDashboardSnapshot(context.uid);
  const state: PlanState = { courses, deadlines, tasks };
  for (const pick of picks) {
    if (findExisting(state.deadlines, state.courses, { ...pick, courseName: pick.calendarName })) continue;
    await addDeadline(context, state, { ...pick, courseName: pick.calendarName });
  }
  return state;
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
  if (status === 504) {
    return `${service} didn't respond. Check your connection and tap Sync again.`;
  }
  if (status === 401) {
    return "Google rejected the sign-in. Tap Sync again.";
  }
  if (status === 403) {
    return `${service} access was blocked. Tap Sync and allow access when Google asks. If it keeps happening, the ${service} API may need to be turned on for this project.`;
  }
  return `${service} returned an error (${status}). Please try again in a minute.`;
}

const REQUEST_TIMEOUT_MS = 15_000;
const PARALLEL_REQUESTS = 4;

/** A request that hangs or drops becomes a 504, so one bad source can't stall the sync. */
const timedFetch: typeof fetch = async (input, init) => {
  try {
    const res = await fetch(input, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    // Reading the body here keeps the time limit on it too.
    return new Response(await res.text(), { status: res.status });
  } catch {
    return new Response(null, { status: 504 });
  }
};

function googleGet(url: string, token: string): Promise<Response> {
  return timedFetch(url, { headers: { Authorization: `Bearer ${token}` } });
}

/** Runs `work` on every item, a few at a time, and keeps the order. */
async function mapLimit<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, worker));
  return results;
}

// ----------------------------------------------------------------- classroom

/** Reads every page of a Classroom list. `ok` is false when any page fails. */
export async function googleList<T>(
  url: string,
  key: string,
  token: string
): Promise<{ items: T[]; ok: boolean }> {
  const items: T[] = [];
  let page = "";
  let complete = false;
  for (let n = 0; n < 20; n += 1) {
    const join = url.includes("?") ? "&" : "?";
    const res = await googleGet(page ? `${url}${join}pageToken=${encodeURIComponent(page)}` : url, token);
    if (!res.ok) return { items, ok: false };
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      return { items, ok: false };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) return { items, ok: false };
    const pageData = data as Record<string, unknown>;
    const pageItems = pageData[key];
    // Google omits empty repeated fields; accept omission as an empty page.
    if (pageItems !== undefined && !Array.isArray(pageItems)) return { items, ok: false };
    if (Array.isArray(pageItems)) items.push(...(pageItems as T[]));
    if (pageData.nextPageToken !== undefined && typeof pageData.nextPageToken !== "string") {
      return { items, ok: false };
    }
    page = typeof pageData.nextPageToken === "string" ? pageData.nextPageToken : "";
    if (!page) {
      complete = true;
      break;
    }
  }
  // A page cap must not make a truncated list look like a complete sync.
  return { items, ok: complete };
}

/** IDs of coursework in this class that the student already turned in. */
async function fetchTurnedInIds(
  classroomCourseId: string,
  token: string
): Promise<{ ids: Set<string>; ok: boolean }> {
  const list = await googleList<{ courseWorkId?: string; state?: string }>(
    `${CLASSROOM_API_BASE}/courses/${encodeURIComponent(classroomCourseId)}/courseWork/-/studentSubmissions?userId=me`,
    "studentSubmissions",
    token
  );
  const ids = new Set(
    list.items
      .filter((s) => s.state === "TURNED_IN" || s.state === "RETURNED")
      .map((s) => s.courseWorkId ?? "")
      .filter(Boolean)
  );
  return { ids, ok: list.ok };
}

interface Attachment {
  title?: string;
  alternateLink?: string;
  url?: string;
  formUrl?: string;
}

interface ClassMaterial {
  id?: string;
  title?: string;
  description?: string;
  alternateLink?: string;
  creationTime?: string;
  materials?: Array<{
    driveFile?: { driveFile?: Attachment };
    link?: Attachment;
    youtubeVideo?: Attachment;
    form?: Attachment;
  }>;
}

/** What the Vault keeps: the post's own words and links. Attached files aren't opened. */
function describeMaterial(m: ClassMaterial): string {
  const links = (m.materials ?? []).flatMap((entry) => {
    const item = entry.driveFile?.driveFile ?? entry.link ?? entry.youtubeVideo ?? entry.form;
    const url = item?.alternateLink ?? item?.url ?? item?.formUrl;
    return url ? [`${item?.title ?? "Attachment"}: ${url}`] : [];
  });
  return [m.title, m.description, ...links, m.alternateLink].filter(Boolean).join("\n");
}

interface CourseWork {
  id?: string;
  title?: string;
  description?: string;
  materials?: ClassMaterial["materials"];
  creationTime?: string;
  dueDate?: { year?: number; month?: number; day?: number };
  dueTime?: { hours?: number; minutes?: number };
}

/** Classroom gives the due date and time in UTC. This is the day it falls on for the student. */
export function classroomDueDate(date: CourseWork["dueDate"], time: CourseWork["dueTime"]): string {
  const { year, month, day } = date ?? {};
  if (!year || !month || !day) return "";
  if (!time) return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return toCalendarDate(new Date(Date.UTC(year, month - 1, day, time.hours ?? 0, time.minutes ?? 0)));
}

// ---------------------------------------------------------------------- sync

/**
 * Pulls Google Calendar events and Classroom coursework, moves deadlines whose Google date
 * changed, imports new schoolwork, and returns other calendar events for the person to pick.
 */
export async function syncGoogleCalendarAndClassroom(
  input: GoogleSyncInput
): Promise<GoogleSyncResult> {
  const { uid, loginHint, today, weaknessLogs, profile } = input;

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

  const { courses, deadlines, tasks } = await fetchDashboardSnapshot(uid);

  // The person's own "skip these" words and the items they deleted before.
  let userKeywords: string[] = [];
  let ignoredIds = new Set<string>();
  let ignoredClassIds = new Set<string>();
  // Classroom gives each class its own calendar with the same name.
  let ignoredClassNames = new Set<string>();
  try {
    const prefs = await fetchSyncPreferences(uid);
    userKeywords = prefs.ignore_keywords.map((word) => word.toLowerCase());
    ignoredIds = new Set(prefs.ignored_event_ids);
    ignoredClassIds = new Set(prefs.ignored_class_ids);
    ignoredClassNames = new Set(
      (prefs.classroom_classes ?? [])
        .filter((c) => ignoredClassIds.has(c.id))
        .map((c) => c.name.toLowerCase())
    );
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
  const daysAhead = (days: number) => new Date(Date.now() + days * 86_400_000);
  const importUntil = toCalendarDate(daysAhead(IMPORT_WINDOW_DAYS));

  // The class is filled in after the deadlines, which may create it.
  const vaultDrafts: Array<VaultDraft & { courseName: string }> = [];
  let vaultNote = "";
  let materialNote = "";
  const calendarItems: Candidate[] = [];
  const courseworkItems: Candidate[] = [];
  const skipContainer = (name: string) =>
    shouldSkipName(name, userKeywords) || mentionsOldSchoolYear(name.toLowerCase());

  // Names of the sources that didn't load, so the result can't claim to be complete.
  const failed = new Set<string>();

  // 1. Dated events from every calendar
  await mapLimit(calendars, async (cal) => {
    const calId = cal.id;
    const calSummary = (cal.summary ?? "").trim();
    if (!calId || skipContainer(calSummary) || ignoredClassNames.has(calSummary.toLowerCase())) {
      return;
    }

    let pageToken = "";
    const seenPageTokens = new Set<string>();
    let complete = false;
    // Bound pagination and detect a repeated token so a broken API response can't hang Sync.
    for (let page = 0; page < 20; page += 1) {
      const eventsRes = await googleGet(
        `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(
          calId
        )}/events?timeMin=${encodeURIComponent(nowIso)}&timeMax=${encodeURIComponent(
          daysAhead(UPDATE_WINDOW_DAYS).toISOString()
        )}&singleEvents=true&orderBy=startTime&maxResults=2500${
          pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""
        }`,
        token
      );
      if (!eventsRes.ok) {
        failed.add(calSummary || "a calendar");
        break;
      }

      let eventsData: {
        nextPageToken?: string;
        items?: Array<{
          id?: string;
          summary?: string;
          recurringEventId?: string;
          start?: { dateTime?: string; date?: string };
        }>;
      };
      try {
        const parsed: unknown = await eventsRes.json();
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Invalid calendar response");
        }
        eventsData = parsed as typeof eventsData;
        if (
          (eventsData.items !== undefined && !Array.isArray(eventsData.items)) ||
          (eventsData.nextPageToken !== undefined &&
            (typeof eventsData.nextPageToken !== "string" || !eventsData.nextPageToken))
        ) {
          throw new Error("Invalid calendar page");
        }
      } catch {
        failed.add(calSummary || "a calendar");
        break;
      }

      for (const ev of eventsData.items ?? []) {
        const title = (ev.summary ?? "").trim();
        const startStr = ev.start?.dateTime ?? ev.start?.date;
        if (!title || !startStr) continue;
        // All-day dates are already YYYY-MM-DD; converting them could shift the day.
        const dueDate = ev.start?.date ?? toCalendarDate(new Date(startStr));
        if (dueDate < today) continue;
        if (
          (ev.id && ignoredIds.has(ev.id)) ||
          (ev.recurringEventId && ignoredIds.has(ev.recurringEventId))
        ) {
          continue;
        }
        calendarItems.push({
          eventId: ev.id,
          seriesId: ev.recurringEventId ?? ev.id,
          title,
          dueDate,
          courseName: calSummary,
          skipped: shouldSkipName(title, userKeywords),
        });
      }

      const next = eventsData.nextPageToken ?? "";
      if (!next) {
        complete = true;
        break;
      }
      if (seenPageTokens.has(next)) {
        failed.add(calSummary || "a calendar");
        break;
      }
      seenPageTokens.add(next);
      pageToken = next;
    }
    if (!complete && !failed.has(calSummary || "a calendar")) {
      failed.add(calSummary || "a calendar");
    }
  });

  // 2. Google Classroom coursework (undated items go to the "No date yet" list)
  const activeCourses = await googleList<{ id?: string; name?: string }>(
    `${CLASSROOM_API_BASE}/courses?courseStates=ACTIVE`,
    "courses",
    token
  );
  const isOld = (postedAt?: string) =>
    Boolean(postedAt) && Date.now() - new Date(postedAt!).getTime() > UNDATED_MAX_AGE_DAYS * 86_400_000;
  // Study guides have no due date; they're planned from their post date.
  const addPost = (eventId: string, title: string, courseName: string, postedAt?: string) => {
    if (!isStudyGuide(title) || matchesIgnoreWord(title, userKeywords) || ignoredIds.has(eventId)) return;
    courseworkItems.push({
      eventId,
      title,
      dueDate: "",
      courseName,
      skipped: isOld(postedAt),
      isPost: true,
    });
  };

  if (!activeCourses.ok) {
    failed.add("Classroom");
  } else {
    // Never replace the remembered class list with a partial result from a failed or capped page.
    // Not awaited: a slow save here shouldn't hold up the sync.
    void saveClassroomClasses(
      uid,
      activeCourses.items.flatMap((c) => (c.id ? [{ id: c.id, name: (c.name ?? "").trim() }] : []))
    ).catch(() => {});
  }
  const wanted = activeCourses.items.flatMap((gc) => {
    const gcId = gc.id;
    const gcName = (gc.name ?? "").trim();
    return !gcId || ignoredClassIds.has(gcId) ? [] : [{ gcId, gcName }];
  });
  // Download a few classes at once, then handle them in order.
  const loaded = await mapLimit(wanted, async ({ gcId, gcName }) => {
    const base = `${CLASSROOM_API_BASE}/courses/${encodeURIComponent(gcId)}`;
    const [posts, materials, work, turnedIn] = await Promise.all([
      fetchAnnouncements(gcId, token, timedFetch),
      googleList<ClassMaterial>(
        `${base}/courseWorkMaterials?courseWorkMaterialStates=PUBLISHED`,
        "courseWorkMaterial",
        token
      ),
      googleList<CourseWork>(`${base}/courseWork?courseWorkStates=PUBLISHED`, "courseWork", token),
      fetchTurnedInIds(gcId, token),
    ]);
    return { gcId, gcName, posts, materials, work, turnedIn };
  });

  for (const { gcId, gcName, posts, materials, work, turnedIn } of loaded) {
    if (posts.status === "scope_missing") vaultNote = " Announcements need permission: sync again and allow it.";
    if (posts.status === "error") vaultNote = " Some announcements couldn't load: sync again to retry.";
    for (const post of posts.items) {
      const clean = stripVisuals([post.text], post.title);
      vaultDrafts.push({
        title: post.title, text: clean.text, classId: null, courseName: gcName, topic: "announcements",
        sourceType: "announcement", materialRole: suggestMaterialRole(post.title),
        visualRefs: clean.visualRefs, schedule: extractSchedule(post.text), scope: "",
        externalSourceId: `classroom-announcement:${gcId}:${post.id}`,
      });
      addPost(`gca_${post.id}`, post.title, gcName, post.updateTime);
    }

    if (!materials.ok) materialNote = " Class materials couldn't load: sync again and allow access.";
    if (!work.ok || !turnedIn.ok || posts.status === "error") failed.add(gcName || "a class");

    for (const m of materials.items) {
      const title = (m.title ?? "").trim();
      if (!m.id || !title) continue;
      addPost(`gcm_${m.id}`, title, gcName, m.creationTime);
      if (matchesIgnoreWord(title, userKeywords) || isOld(m.creationTime)) continue;
      const clean = stripVisuals([describeMaterial(m)], title);
      vaultDrafts.push({
        title, text: clean.text, classId: null, courseName: gcName, topic: "materials",
        sourceType: isStudyGuide(title) ? "guide" : "notes",
        materialRole: suggestMaterialRole(title), visualRefs: clean.visualRefs,
        schedule: null, scope: "", externalSourceId: `classroom-material:${gcId}:${m.id}`,
      });
    }

    // Without a complete submissions list, don't create tasks that may already be turned in.
    for (const cw of turnedIn.ok ? work.items : []) {
      const cwTitle = (cw.title ?? "").trim();
      // Teachers' coursework is real work: only the person's own words skip it.
      if (!cwTitle || matchesIgnoreWord(cwTitle, userKeywords)) continue;
      if (cw.id && turnedIn.ids.has(cw.id)) continue; // already handed in

      const cwEventId = cw.id ? `gcw_${cw.id}` : undefined;
      if (cwEventId && ignoredIds.has(cwEventId)) continue;
      const dueDate = classroomDueDate(cw.dueDate, cw.dueTime);
      const hasDate = dueDate !== "";

      const ageDays = cw.creationTime
        ? (Date.now() - new Date(cw.creationTime).getTime()) / 86_400_000
        : 0;
      courseworkItems.push({
        eventId: cwEventId,
        title: cwTitle,
        dueDate,
        courseName: gcName,
        skipped: hasDate ? dueDate < today : ageDays > UNDATED_MAX_AGE_DAYS,
      });
    }
  }

  const context: PlanContext = { uid, today, weaknessLogs, profile };
  const state: PlanState = { courses, deadlines, tasks };
  let importedCount = 0;
  let tbdImportedCount = 0;
  let updatedCount = 0;

  // Move dates first, so a second copy of the same item (Classroom also writes to Calendar)
  // is recognized below instead of being imported again.
  for (const item of [...calendarItems, ...courseworkItems]) {
    const existing = state.deadlines.find(
      (d) => item.eventId && d.google_event_id === item.eventId
    );
    if (!existing || !item.dueDate || item.dueDate < today) continue;
    if (await applyGoogleDate(context, state, existing, item.dueDate)) updatedCount += 1;
  }

  const unsure: Candidate[] = [];
  for (const item of calendarItems) {
    if (item.skipped || item.dueDate > importUntil || findExisting(state.deadlines, state.courses, item)) continue;
    // Repeating events are usually timetable slots ("Chem Lab"), so the person decides.
    if (item.seriesId !== item.eventId || !looksAcademic(item.title)) {
      unsure.push(item);
      continue;
    }
    await addDeadline(context, state, item);
    importedCount += 1;
  }
  for (const item of courseworkItems) {
    if (item.skipped || findExisting(state.deadlines, item)) continue;
    await addDeadline(context, state, item);
    if (item.dueDate) importedCount += 1;
    else tbdImportedCount += 1;
  }

  // Announced exams: clear ones are added now, so study guides can be matched to them.
  const mentioned: CalendarPick[] = [];
  for (const m of examMentions({
    classes: loaded.map(({ gcName, posts }) => ({ courseName: gcName, posts: posts.items })),
    courses: state.courses,
    deadlines: state.deadlines,
    ignoredIds,
    today,
  })) {
    const { eventId, title, dueDate, courseName, sure } = m;
    if (sure) {
      await addDeadline(context, state, { eventId, title, dueDate, courseName });
      importedCount += 1;
    } else {
      mentioned.push({ eventId, seriesId: eventId, title, dueDate, calendarName: courseName, fromPost: true });
    }
  }

  // One row per repeating series, soonest first.
  const picks = new Map<string, CalendarPick>();
  for (const item of unsure.sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    const { eventId, seriesId, title, dueDate, courseName } = item;
    if (!eventId || !seriesId || picks.has(seriesId) || findExisting(state.deadlines, item)) continue;
    picks.set(seriesId, { eventId, seriesId, title, dueDate, calendarName: courseName });
  }

  if (vaultDrafts.length) {
    const drafts: VaultDraft[] = [];
    for (const { courseName, ...draft } of vaultDrafts) {
      const gem = pickSubjectGem(courseName.toLowerCase()) ?? "Concept Explorer";
      const { course, isNewCourse } = ensureCourse(state, courseName, gem);
      if (isNewCourse) await saveCourse(uid, course);
      drafts.push({ ...draft, classId: course.id });
    }
    const saved = await saveVaultItems(uid, drafts);
    if (!saved.ok) vaultNote = " Class posts weren't saved to the Vault: sync again to retry.";
  }

  // A class with only files still needs to exist, or they'd have nowhere to go.
  for (const { gcName, materials, work, posts } of loaded) {
    const hasFiles = [...materials.items, ...work.items, ...(posts.all ?? [])].some((p) => p.materials?.length);
    if (!hasFiles) continue;
    const gem = pickSubjectGem(gcName.toLowerCase()) ?? "Concept Explorer";
    const { course, isNewCourse } = ensureCourse(state, gcName, gem);
    if (isNewCourse) await saveCourse(uid, course);
  }

  // Not awaited: reading files can take minutes and the plan is already saved.
  const studyGuides = matchStudyGuides({
      uid,
      token,
      today,
      courses: state.courses,
      deadlines: state.deadlines,
      classFiles: loaded.map(({ gcId, gcName, posts, materials, work }) => ({
        courseName: gcName,
        incomplete: !materials.ok || !work.ok || posts.status === "error" || posts.status === "scope_missing",
        posts: [
          ...materials.items.map((m) => classPost(`gcm_${m.id}`, `classroom-material:${gcId}:${m.id}`, m.title, m.description, m.materials)),
          ...(posts.all ?? []).map((a) => classPost(`gca_${a.id}`, `classroom-announcement:${gcId}:${a.id}`, a.title, a.text, a.materials)),
          ...work.items.map((w) => classPost(`gcw_${w.id}`, null, w.title, w.description, w.materials)),
        ],
      })),
  }).catch(() => " Study guides couldn't be matched: sync again to retry.");

  state.tasks = await withSavedChanges(uid, state.tasks).catch(() => state.tasks);

  const handedIn = new Set(loaded.flatMap((c) => Array.from(c.turnedIn.ids, (id) => `gcw_${id}`)));
  const turnedIn = state.deadlines.filter(
    (d) =>
      handedIn.has(d.google_event_id ?? "") &&
      state.tasks.some((t) => t.deadline_id === d.id && t.status === "PENDING")
  );

  return {
    turnedIn,
    studyGuides,
    vaultNote: vaultNote + materialNote,
    failedSources: Array.from(failed),
    ...state,
    importedCount,
    tbdImportedCount,
    updatedCount,
    picks: [...mentioned, ...picks.values()],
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
  const lines: string[] = [];
  if (parts.length > 0) lines.push(`Synced ${parts.join(" and ")}.`);
  if (result.updatedCount > 0) {
    lines.push(`Moved ${result.updatedCount} date${result.updatedCount === 1 ? "" : "s"}.`);
  }
  if (lines.length > 0) lines.push("Your plan is updated.");
  if (result.picks.length > 0) lines.push("Some items need your OK below.");
  const failed = result.failedSources ?? [];
  if (failed.length > 0) {
    lines.unshift(`Sync incomplete: ${failed.join(", ")} didn't load. Tap Sync again.`);
  }
  const summary = lines.length > 0 ? lines.join(" ") : "Already up to date.";
  return summary + (result.vaultNote ?? "");
}
