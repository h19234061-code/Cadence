"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AlertTriangle, CalendarClock, Clock, Layers, Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import { DeadlinesPostponeSection } from "@/components/dashboard/DeadlinesPostponeSection";
import { signInWithGoogle } from "@/lib/firebase";
import {
  createDeadlineWithSchedule,
  deleteDeadlineAndTasks,
  fetchDashboardSnapshot,
  scheduleTbdDeadline,
  syncScheduleChanges,
  type CourseRecord,
  type DeadlineRecord,
  type StudyTaskRecord,
  type WeaknessLogRecord,
} from "@/lib/firestore";
import type { GemName } from "@/lib/gems";
import {
  rescheduleDeadline,
  toCalendarDate,
  type DeadlineType,
  type ScheduleWarning,
} from "@/lib/scheduler";

const START_WINDOWS = [
  { type: "QUIZ", window: "4 days before due date", badge: "border-cyan-500/30 bg-cyan-500/10 text-cyan-300" },
  { type: "EXAM", window: "7 days before due date", badge: "border-violet-500/30 bg-violet-500/10 text-violet-300" },
  { type: "FINAL", window: "12 days before due date", badge: "border-rose-500/30 bg-rose-500/10 text-rose-300" },
  { type: "PROJECT", window: "Immediate start (today)", badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" },
  { type: "ASSIGNMENT", window: "2 days before due date", badge: "border-amber-500/30 bg-amber-500/10 text-amber-300" },
];

const LEVEL_STAGES = [
  { day: "Day 1", stage: "Concept Overview + Levels 1 & 2", target: "level_target = 2" },
  { day: "Day 2", stage: "Level 3 — Standard Mechanics", target: "level_target = 3" },
  { day: "Day 3", stage: "Level 4 — Traps & Edge Cases", target: "level_target = 4" },
  { day: "Day 4", stage: "Level 5 — Boss Synthesis", target: "level_target = 5" },
  { day: "Day 5+", stage: "Non-Repetitive Drills & Sprints", target: "STUDY / FINALS_PREP" },
  { day: "Due - 1d", stage: "Final Practice Test & Weakness Review", target: "Night before exam" },
];

const CALENDAR_API_BASE = "https://googleapis.com";
const CLASSROOM_API_BASE = "https://googleapis.com";

const subscribeNoop = () => () => {};

function useTodayIsoDate(): string {
  return useSyncExternalStore(
    subscribeNoop,
    () => toCalendarDate(new Date()),
    () => "2026-12-14"
  );
}

function classifyTitle(lower: string): { type: DeadlineType; recommendedGem: GemName } {
  if (lower.includes("final")) {
    return { type: "FINAL", recommendedGem: "Concept Explorer" };
  }
  if (lower.includes("exam") || lower.includes("midterm")) {
    const gem: GemName = lower.includes("math")
      ? "Math Boss Tutor"
      : lower.includes("science") ||
        lower.includes("bio") ||
        lower.includes("chem") ||
        lower.includes("phys")
      ? "Science Mastery Tutor"
      : lower.includes("econ") || lower.includes("bus")
      ? "Econ & Business Strategist"
      : lower.includes("eng")
      ? "English & Writing Coach"
      : "Concept Explorer";
    return { type: "EXAM", recommendedGem: gem };
  }
  if (lower.includes("quiz")) {
    return { type: "QUIZ", recommendedGem: "Concept Explorer" };
  }
  if (lower.includes("project") || lower.includes("paper") || lower.includes("lab")) {
    return { type: "PROJECT", recommendedGem: "Project & Assignment Architect" };
  }
  return { type: "ASSIGNMENT", recommendedGem: "Project & Assignment Architect" };
}

function shouldSkipName(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("holiday") ||
    lower.includes("contacts") ||
    lower.includes("birthday") ||
    lower.includes("reminders") ||
    lower.includes("no school") ||
    lower.includes("break") ||
    lower.includes("office hours") ||
    lower.includes("zoom") ||
    lower.includes("advisory") ||
    lower.includes("slot booking") ||
    lower.includes("2023") ||
    lower.includes("2024") ||
    lower.includes("2025") ||
    lower.includes("9a") ||
    lower.includes("6th") ||
    lower.includes("idp")
  );
}

export default function DeadlinesPage() {
  const { user } = useAuth();
  const today = useTodayIsoDate();

  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineRecord[]>([]);
  const [tasks, setTasks] = useState<StudyTaskRecord[]>([]);
  const [weaknessLogs, setWeaknessLogs] = useState<WeaknessLogRecord[]>([]);
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [postponingId, setPostponingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<ScheduleWarning[]>([]);
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [googleSyncStatus, setGoogleSyncStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchDashboardSnapshot(user.uid)
      .then((snap) => {
        if (cancelled) return;
        setCourses(snap.courses);
        setDeadlines(snap.deadlines);
        setTasks(snap.tasks);
        setWeaknessLogs(snap.weaknessLogs);
        setErrorBanner(null);
        setLoadedUid(user.uid);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to load Deadlines from Firestore."
        );
        setLoadedUid(user.uid);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const loading = Boolean(user) && loadedUid !== user?.uid;
  const activeCourses = useMemo(() => (user ? courses : []), [user, courses]);
  const activeDeadlines = useMemo(() => (user ? deadlines : []), [user, deadlines]);
  const activeTasks = useMemo(() => (user ? tasks : []), [user, tasks]);
  const activeWeaknessLogs = useMemo(
    () => (user ? weaknessLogs : []),
    [user, weaknessLogs]
  );
  const courseMap = useMemo(
    () => new Map(activeCourses.map((c) => [c.id, c])),
    [activeCourses]
  );

  const handlePostponeDeadline = async (
    deadline: DeadlineRecord,
    newDueDate: string
  ) => {
    if (!user) return;
    setPostponingId(deadline.id);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const updatedDeadline: DeadlineRecord = {
        ...deadline,
        due_date: newDueDate,
        is_tbd: false,
        updated_at: new Date().toISOString(),
      };
      const nextDeadlines = activeDeadlines
        .map((d) => (d.id === deadline.id ? updatedDeadline : d))
        .filter((d) => !d.is_tbd && Boolean(d.due_date));

      const rebuilt = rescheduleDeadline(deadline, updatedDeadline, activeTasks, {
        today,
        deadlines: nextDeadlines,
        weaknessLogs: activeWeaknessLogs,
      });

      const savedTasks = await syncScheduleChanges({
        uid: user.uid,
        previousTaskIds: activeTasks.map((t) => t.id),
        nextTasks: rebuilt.tasks,
        updatedDeadline,
      });

      setDeadlines((prev) =>
        prev.map((d) => (d.id === deadline.id ? updatedDeadline : d))
      );
      setTasks(savedTasks);
      setWarnings(rebuilt.warnings);
      setStatusBanner(
        `Postponed "${deadline.title}" to ${newDueDate}: rebuilt ${rebuilt.generatedCount} task(s).`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to postpone deadline."
      );
    } finally {
      setPostponingId(null);
    }
  };

  const handleScheduleTbd = async (
    deadline: DeadlineRecord,
    newDueDate: string
  ) => {
    if (!user) return;
    setPostponingId(deadline.id);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await scheduleTbdDeadline({
        uid: user.uid,
        deadline,
        newDueDate,
        existingDeadlines: activeDeadlines,
        existingTasks: activeTasks,
        weaknessLogs: activeWeaknessLogs,
        today,
      });
      setDeadlines((prev) =>
        prev.map((d) => (d.id === deadline.id ? res.deadline : d))
      );
      setTasks(res.tasks);
      setStatusBanner(
        `Scheduled TBD item "${res.deadline.title}" for ${newDueDate} and generated backward study levels.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to schedule TBD deadline."
      );
    } finally {
      setPostponingId(null);
    }
  };

  const handleDeleteDeadline = async (deadline: DeadlineRecord) => {
    if (!user) return;
    setDeletingId(deadline.id);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const remainingTasks = await deleteDeadlineAndTasks({
        uid: user.uid,
        deadlineId: deadline.id,
        existingTasks: activeTasks,
      });
      setDeadlines((prev) => prev.filter((d) => d.id !== deadline.id));
      setTasks(remainingTasks);
      setStatusBanner(`Removed "${deadline.title}" and its linked tasks.`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to delete deadline."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleSyncGoogleCalendar = async () => {
    if (!user) return;
    setSyncingGoogle(true);
    setGoogleSyncStatus(null);
    setErrorBanner(null);

    try {
      const authResult = await signInWithGoogle();
      const token = authResult.accessToken;
      if (!token) {
        throw new Error(
          "Could not acquire Google access token. Please ensure popups are allowed."
        );
      }

      const listRes = await fetch(`${CALENDAR_API_BASE}/users/me/calendarList`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!listRes.ok) {
        const errData = await listRes.json().catch(() => ({}));
        throw new Error(
          errData.error?.message || `Google Calendar List API error (${listRes.status})`
        );
      }

      const listData = (await listRes.json()) as {
        items?: Array<{ id?: string; summary?: string }>;
      };

      const calendars = listData.items ?? [];
      const nowIso = new Date().toISOString();
      const thirtyDaysLater = new Date(
        Date.now() + 30 * 24 * 60 * 60 * 1000
      ).toISOString();

      let importedCount = 0;
      let tbdImportedCount = 0;
      const nextDeadlines = [...activeDeadlines];
      const nextCourses = [...courses];
      let nextTasks = [...activeTasks];

      const ensureCourse = (rawCourseName: string, recommendedGem: GemName): { course: CourseRecord; isNew: boolean } => {
        const cleanName = rawCourseName.split(" - ")[0].trim() || "Google Classroom 2026-2027";
        const found = nextCourses.find((c) => c.name.toLowerCase() === cleanName.toLowerCase());
        if (found) return { course: found, isNew: false };
        const createdCourse: CourseRecord = {
          id: `course_gcal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName,
          color: "#3B82F6",
          active_school_year: "2026-2027",
          recommended_gem: recommendedGem,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        nextCourses.push(createdCourse);
        return { course: createdCourse, isNew: true };
      };

      // 1. Sync dated events from all active Google Calendars
      for (const cal of calendars) {
        const calId = cal.id;
        const calSummary = (cal.summary ?? "").trim();
        if (!calId || shouldSkipName(calSummary)) continue;

        const eventsRes = await fetch(
          `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(
            calId
          )}/events?timeMin=${encodeURIComponent(nowIso)}&timeMax=${encodeURIComponent(
            thirtyDaysLater
          )}&singleEvents=true&orderBy=startTime`,
          { headers: { Authorization: `Bearer ${token}` } }
        );

        if (!eventsRes.ok) continue;

        const eventsData = (await eventsRes.json()) as {
          items?: Array<{
            id?: string;
            summary?: string;
            start?: { dateTime?: string; date?: string };
          }>;
        };

        for (const ev of eventsData.items ?? []) {
          const summary = (ev.summary ?? "").trim();
          if (!summary || shouldSkipName(summary)) continue;

          const startStr = ev.start?.dateTime ?? ev.start?.date;
          if (!startStr) continue;
          const dueDate = toCalendarDate(new Date(startStr));
          if (dueDate < today) continue;

          const lower = summary.toLowerCase();
          const eventId = ev.id;
          const alreadyExists = nextDeadlines.some(
            (d) =>
              (eventId && d.google_event_id === eventId) ||
              (d.title.toLowerCase() === lower && d.due_date === dueDate)
          );
          if (alreadyExists) continue;

          const { type, recommendedGem } = classifyTitle(lower);
          const { course, isNew } = ensureCourse(calSummary, recommendedGem);

          const created = await createDeadlineWithSchedule({
            uid: user.uid,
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
            weaknessLogs: activeWeaknessLogs,
            today,
          });

          nextDeadlines.push(created.deadline);
          nextTasks = created.tasks;
          importedCount++;
        }
      }

      // 2. Sync Google Classroom coursework (captures "No due date" items into TBD Queue)
      const coursesRes = await fetch(`${CLASSROOM_API_BASE}/courses?courseStates=ACTIVE`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (coursesRes.ok) {
        const coursesData = (await coursesRes.json()) as {
          courses?: Array<{ id?: string; name?: string }>;
        };

        for (const gc of coursesData.courses ?? []) {
          const gcId = gc.id;
          const gcName = (gc.name ?? "").trim();
          if (!gcId || shouldSkipName(gcName)) continue;

          const cwRes = await fetch(
            `${CLASSROOM_API_BASE}/courses/${encodeURIComponent(gcId)}/courseWork?courseWorkStates=PUBLISHED`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (!cwRes.ok) continue;

          const cwData = (await cwRes.json()) as {
            courseWork?: Array<{
              id?: string;
              title?: string;
              dueDate?: { year?: number; month?: number; day?: number };
            }>;
          };

          for (const cw of cwData.courseWork ?? []) {
            const cwTitle = (cw.title ?? "").trim();
            if (!cwTitle || shouldSkipName(cwTitle)) continue;

            const lower = cwTitle.toLowerCase();
            const cwEventId = cw.id ? `gcw_${cw.id}` : undefined;
            const hasDate = Boolean(cw.dueDate?.year && cw.dueDate?.month && cw.dueDate?.day);
            const dueDate = hasDate
              ? `${cw.dueDate!.year}-${String(cw.dueDate!.month).padStart(2, "0")}-${String(
                  cw.dueDate!.day
                ).padStart(2, "0")}`
              : "";

            if (hasDate && dueDate < today) continue;

            const alreadyExists = nextDeadlines.some(
              (d) =>
                (cwEventId && d.google_event_id === cwEventId) ||
                (d.title.toLowerCase() === lower && (d.due_date || "") === dueDate)
            );
            if (alreadyExists) continue;

            const { type, recommendedGem } = classifyTitle(lower);
            const { course, isNew } = ensureCourse(gcName, recommendedGem);

            const created = await createDeadlineWithSchedule({
              uid: user.uid,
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
              weaknessLogs: activeWeaknessLogs,
              today,
            });

            nextDeadlines.push(created.deadline);
            nextTasks = created.tasks;
            if (!hasDate) {
              tbdImportedCount++;
            } else {
              importedCount++;
            }
          }
        }
      }

      setCourses(nextCourses);
      setDeadlines(nextDeadlines);
      setTasks(nextTasks);
      setGoogleSyncStatus(
        importedCount > 0 || tbdImportedCount > 0
          ? `Synced ${importedCount} dated deadline(s) and ${tbdImportedCount} undated TBD item(s)!`
          : "Google Calendar & Classroom sync complete — all upcoming 2026-2027 items are up to date."
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : "Failed to sync Google Calendar and Classroom."
      );
    } finally {
      setSyncingGoogle(false);
    }
  };

  const handleCreateDeadline = async (payload: {
    title: string;
    type: DeadlineType;
    dueDate: string;
    isTbd: boolean;
    courseId?: string;
    courseName: string;
    recommendedGem: GemName;
  }) => {
    if (!user) return;
    setErrorBanner(null);
    try {
      const now = new Date().toISOString();
      const existingCourse = payload.courseId
        ? activeCourses.find((c) => c.id === payload.courseId)
        : undefined;

      const course: CourseRecord = existingCourse ?? {
        id: `course_${Date.now()}`,
        name: payload.courseName,
        color: "#06B6D4",
        active_school_year: "2026-2027",
        recommended_gem: payload.recommendedGem,
        created_at: now,
        updated_at: now,
      };

      const created = await createDeadlineWithSchedule({
        uid: user.uid,
        course,
        isNewCourse: !existingCourse,
        deadlineTitle: payload.title,
        deadlineType: payload.type,
        dueDate: payload.dueDate,
        isTbd: payload.isTbd,
        recommendedGem: payload.recommendedGem,
        existingDeadlines: activeDeadlines,
        existingTasks: activeTasks,
        weaknessLogs: activeWeaknessLogs,
        today,
      });

      if (!existingCourse) {
        setCourses((prev) => [...prev, course]);
      }
      setDeadlines((prev) => [...prev, created.deadline]);
      setTasks(created.tasks);
      setStatusBanner(
        payload.isTbd
          ? `Added "${created.deadline.title}" to your TBD / Unscheduled Queue.`
          : `Scheduled "${created.deadline.title}" (due ${created.deadline.due_date}) in Cloud Firestore.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to create deadline."
      );
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Deadlines &amp; Backward Scheduler
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Track quizzes, exams, finals, projects, and assignments with automatic backward progression and +14d / +30d Boss Recall.
        </p>
      </div>

      <AuthStatusBanner />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-500/30 bg-cyan-500/[0.08] p-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-white">Google Calendar &amp; Classroom Integration</h2>
          <p className="text-xs text-zinc-300">
            Syncs dated events for the next 30 days plus undated Classroom coursework into your TBD Queue.
          </p>
        </div>
        <button
          type="button"
          disabled={syncingGoogle || !user}
          onClick={() => void handleSyncGoogleCalendar()}
          className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
        >
          {syncingGoogle ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Syncing Classroom…
            </>
          ) : (
            <>
              <CalendarClock className="h-4 w-4" />
              Sync Google Calendar / Classroom
            </>
          )}
        </button>
      </div>

      {googleSyncStatus ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          {googleSyncStatus}
        </div>
      ) : null}

      {statusBanner ? (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-xs text-cyan-100">
          {statusBanner}
        </div>
      ) : null}

      {errorBanner ? (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {errorBanner}
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Schedule Guardrail Alerts
          </div>
          {warnings.map((w, idx) => (
            <p key={`${w.deadline_id}-${idx}`}>• {w.message}</p>
          ))}
        </div>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-10 text-xs text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-400" />
          Loading deadlines from Cloud Firestore...
        </div>
      ) : user ? (
        <DeadlinesPostponeSection
          deadlines={activeDeadlines}
          courses={activeCourses}
          courseMap={courseMap}
          tasks={activeTasks}
          today={today}
          postponingId={postponingId}
          deletingId={deletingId}
          onPostponeDeadline={handlePostponeDeadline}
          onScheduleTbdDeadline={handleScheduleTbd}
          onDeleteDeadline={handleDeleteDeadline}
          onCreateDeadline={handleCreateDeadline}
        />
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Smart Start Windows */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-5">
          <div className="mb-4 flex items-center gap-2">
            <Clock className="h-4 w-4 text-cyan-300" />
            <h2 className="text-sm font-semibold text-white">Smart Start Windows</h2>
          </div>
          <div className="space-y-2.5">
            {START_WINDOWS.map((item) => (
              <div
                key={item.type}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-xs"
              >
                <span className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${item.badge}`}>
                  {item.type}
                </span>
                <span className="text-zinc-300">{item.window}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Strict Chronological Level Progression */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-5">
          <div className="mb-4 flex items-center gap-2">
            <Layers className="h-4 w-4 text-violet-300" />
            <h2 className="text-sm font-semibold text-white">Chronological Level Progression</h2>
          </div>
          <div className="space-y-2.5">
            {LEVEL_STAGES.map((item) => (
              <div
                key={item.day}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="w-16 shrink-0 font-mono text-[11px] text-cyan-300">
                    {item.day}
                  </span>
                  <span className="truncate text-zinc-200">{item.stage}</span>
                </div>
                <span className="hidden shrink-0 font-mono text-[10px] text-zinc-500 sm:inline">
                  {item.target}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
