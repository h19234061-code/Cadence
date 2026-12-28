"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Database,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { friendlyError } from "@/lib/friendlyError";
import { pickCourseColor } from "@/lib/courseColors";
import { currentSchoolYear } from "@/lib/schoolYear";
import {
  describeSyncResult,
  GoogleSyncError,
  type CalendarPick,
  syncGoogleCalendarAndClassroom,
} from "@/lib/googleSync";
import { addIgnoredEventIds, eventIdsToIgnore, fetchStudyProfileId } from "@/lib/settings";
import { markSynced, useLastSynced, useSyncProgress } from "@/lib/syncState";
import { useTodayIsoDate, useTodayLabel } from "@/lib/useToday";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import { CalendarPicks } from "@/components/CalendarPicks";
import { TurnedInNotice } from "@/components/TurnedInNotice";
import { DeadlinesPostponeSection } from "@/components/dashboard/DeadlinesPostponeSection";
import { RecentSessions } from "@/components/dashboard/RecentSessions";
import { FirstRunChecklist } from "@/components/dashboard/FirstRunChecklist";
import { TimeLimit } from "@/components/dashboard/TimeLimit";
import { StudyToday } from "@/components/dashboard/StudyToday";
import {
  createDeadlineWithSchedule,
  deleteDeadlineAndTasks,
  fetchDashboardSnapshot,
  scheduleTbdDeadline,
  seedSampleStudyData,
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
  DEFAULT_STUDY_PROFILE_ID,
  getStudyProfile,
  type DeadlineType,
  type StudyProfileId,
  type ScheduleWarning,
} from "@/lib/scheduler";

export default function DailyDashboardPage() {
  const { user, loading: authLoading } = useAuth();
  const today = useTodayIsoDate();
  const todayLabel = useTodayLabel();
  const lastSynced = useLastSynced(user?.uid);
  const lastLoadedAt = useRef(0);

  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineRecord[]>([]);
  const [tasks, setTasks] = useState<StudyTaskRecord[]>([]);
  const [weaknessLogs, setWeaknessLogs] = useState<WeaknessLogRecord[]>([]);

  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [postponingId, setPostponingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const syncProgress = useSyncProgress();
  const [syncing, setSyncing] = useState(false);
  const [profileId, setProfileId] = useState<StudyProfileId>(DEFAULT_STUDY_PROFILE_ID);
  const profile = getStudyProfile(profileId);

  const [calendarPicks, setCalendarPicks] = useState<CalendarPick[]>([]);
  const [turnedIn, setTurnedIn] = useState<DeadlineRecord[]>([]);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<ScheduleWarning[]>([]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    Promise.all([
      fetchDashboardSnapshot(user.uid),
      fetchStudyProfileId(user.uid).catch(() => null),
    ])
      .then(([snap, savedProfile]) => {
        if (cancelled) return;
        setProfileId(savedProfile ?? DEFAULT_STUDY_PROFILE_ID);
        lastLoadedAt.current = Date.now();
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
          friendlyError(err, "Couldn't load your study data. Please try again.")
        );
        setLoadedUid(user.uid);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  // A Home Screen app can stay open for hours. When it comes back to the foreground after a
  // while, pull fresh data so a sync on another device (or a new day) shows up.
  useEffect(() => {
    if (!user) return;
    const uid = user.uid;
    const refreshIfStale = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastLoadedAt.current < 10 * 60_000) return;
      if (syncing || postponingId || deletingId) return;
      fetchDashboardSnapshot(uid)
        .then((snap) => {
          lastLoadedAt.current = Date.now();
          setCourses(snap.courses);
          setDeadlines(snap.deadlines);
          setTasks(snap.tasks);
          setWeaknessLogs(snap.weaknessLogs);
        })
        .catch(() => {
          // Keep showing what is already on screen if the refresh fails.
        });
    };
    document.addEventListener("visibilitychange", refreshIfStale);
    return () => document.removeEventListener("visibilitychange", refreshIfStale);
  }, [user, syncing, postponingId, deletingId]);

  const loadingData = Boolean(user) && loadedUid !== user?.uid;
  const activeCourses = useMemo(() => (user ? courses : []), [user, courses]);
  const activeDeadlines = useMemo(() => (user ? deadlines : []), [user, deadlines]);
  const activeTasks = useMemo(
    () => (user ? tasks.filter((t) => !t.unscheduled) : []),
    [user, tasks]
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
      // Saved data, not the screen: another tab or device may have changed the plan.
      const latest = await fetchDashboardSnapshot(user.uid);
      const current = latest.deadlines.find((d) => d.id === deadline.id);
      if (!current) {
        setErrorBanner("That deadline was removed on another device. Reload to see the latest.");
        return;
      }
      const updatedDeadline: DeadlineRecord = {
        ...current,
        due_date: newDueDate,
        updated_at: new Date().toISOString(),
      };

      const nextDeadlines = latest.deadlines
        .map((d) => (d.id === deadline.id ? updatedDeadline : d))
        .sort((a, b) => a.due_date.localeCompare(b.due_date));

      const rebuilt = rescheduleDeadline(current, updatedDeadline, latest.tasks, {
        today,
        deadlines: nextDeadlines,
        weaknessLogs: latest.weaknessLogs,
        profile,
      });

      const savedTasks = await syncScheduleChanges({
        uid: user.uid,
        previousTaskIds: latest.tasks.map((t) => t.id),
        previousTasks: latest.tasks,
        nextTasks: rebuilt.tasks,
        updatedDeadline,
      });

      setDeadlines(nextDeadlines);
      setTasks(savedTasks);
      setWarnings(rebuilt.warnings);
      setStatusBanner(
        `Moved "${deadline.title}" to ${newDueDate}. Kept ${rebuilt.preservedCount} finished task(s) and rebuilt ${rebuilt.generatedCount} remaining one(s).`
      );
    } catch (err) {
      setErrorBanner(
        friendlyError(err, "Couldn't change that date. Please try again.")
      );
    } finally {
      setPostponingId(null);
    }
  };

  const handleCreateDeadline = async (payload: {
    courseName: string;
    courseId?: string;
    title: string;
    type: DeadlineType;
    dueDate: string;
    recommendedGem: GemName;
  }) => {
    if (!user) return;
    setErrorBanner(null);

    try {
      const latest = await fetchDashboardSnapshot(user.uid);
      const now = new Date().toISOString();
      const existingCourse = payload.courseId
        ? latest.courses.find((c) => c.id === payload.courseId)
        : undefined;

      const course: CourseRecord = existingCourse ?? {
        id: `course_${Date.now()}`,
        name: payload.courseName,
        color: pickCourseColor(latest.courses.length),
        active_school_year: currentSchoolYear(),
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
        recommendedGem: payload.recommendedGem,
        existingDeadlines: latest.deadlines,
        existingTasks: latest.tasks,
        weaknessLogs: latest.weaknessLogs,
        today,
        profile,
      });

      setCourses(existingCourse ? latest.courses : [...latest.courses, course]);
      setDeadlines(
        [...latest.deadlines, created.deadline].sort((a, b) =>
          a.due_date.localeCompare(b.due_date)
        )
      );
      setTasks(created.tasks);
      setWarnings(created.warnings);
      setStatusBanner(
        `Added "${created.deadline.title}" (due ${created.deadline.due_date}) and built your study plan.`
      );
    } catch (err) {
      setErrorBanner(
        friendlyError(err, "Couldn't add that deadline. Please try again.")
      );
    }
  };

  const handleDeleteDeadline = async (deadline: DeadlineRecord) => {
    if (!user) return;
    setDeletingId(deadline.id);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      // Saved data, not the screen: another tab or device may have changed the plan.
      const latest = await fetchDashboardSnapshot(user.uid);
      const current = latest.deadlines.find((d) => d.id === deadline.id);
      if (!current) {
        setErrorBanner("That deadline was removed on another device. Reload to see the latest.");
        return;
      }
      const remaining = await deleteDeadlineAndTasks({
        uid: user.uid,
        deadlineId: deadline.id,
        existingTasks: latest.tasks,
        existingDeadlines: latest.deadlines,
      });
      setDeadlines((prev) => prev.filter((d) => d.id !== deadline.id));
      setTasks(remaining);
      if (deadline.google_event_id) {
        void addIgnoredEventIds(user.uid, eventIdsToIgnore(deadline.google_event_id)).catch(
          () => {}
        );
      }
      setStatusBanner(
        deadline.google_event_id
          ? `Deleted "${deadline.title}". Sync won't add it back.`
          : `Deleted "${deadline.title}".`
      );
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't delete that deadline. Please try again."));
    } finally {
      setDeletingId(null);
    }
  };

  const handleScheduleTbdDeadline = async (
    deadline: DeadlineRecord,
    newDueDate: string
  ) => {
    if (!user) return;
    setPostponingId(deadline.id);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      // Saved data, not the screen: another tab or device may have changed the plan.
      const latest = await fetchDashboardSnapshot(user.uid);
      const current = latest.deadlines.find((d) => d.id === deadline.id);
      if (!current) {
        setErrorBanner("That deadline was removed on another device. Reload to see the latest.");
        return;
      }
      const result = await scheduleTbdDeadline({
        uid: user.uid,
        deadline: current,
        newDueDate,
        existingDeadlines: latest.deadlines,
        existingTasks: latest.tasks,
        weaknessLogs: latest.weaknessLogs,
        today,
        profile,
      });
      setDeadlines((prev) =>
        prev
          .map((d) => (d.id === deadline.id ? result.deadline : d))
          .sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""))
      );
      setTasks(result.tasks);
      setWarnings(result.warnings);
      setStatusBanner(
        `Set "${deadline.title}" for ${newDueDate} and built your study plan.`
      );
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't set that date. Please try again."));
    } finally {
      setPostponingId(null);
    }
  };

  const handleSyncGoogle = async () => {
    if (!user) return;
    setSyncing(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const result = await syncGoogleCalendarAndClassroom({
        uid: user.uid,
        loginHint: user.email,
        today,
        courses,
        deadlines,
        tasks,
        weaknessLogs,
        profile,
      });
      setCourses(result.courses);
      setDeadlines(
        [...result.deadlines].sort((a, b) =>
          (a.due_date || "").localeCompare(b.due_date || "")
        )
      );
      setTasks(result.tasks);
      markSynced(user.uid);
      setCalendarPicks(result.picks);
      setTurnedIn(result.turnedIn ?? []);
      setWarnings(result.warnings ?? []);
      const checking = result.studyGuides ? " Checking class files, keep this page open…" : "";
      setStatusBanner(`${describeSyncResult(result)}${checking}`);
      void result.studyGuides?.then((note) => {
        setStatusBanner((banner) => `${(banner ?? "").replace(checking, "")}${note}`);
      });
    } catch (err) {
      setErrorBanner(
        err instanceof GoogleSyncError
          ? err.message
          : friendlyError(err, "Couldn't sync with Google. Please try again.")
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleSeedSample = async () => {
    if (!user) return;
    setSeeding(true);
    setErrorBanner(null);
    try {
      const snap = await seedSampleStudyData(user.uid, today);
      setCourses(snap.courses);
      setDeadlines(snap.deadlines);
      setTasks(snap.tasks);
      setWeaknessLogs(snap.weaknessLogs);
      setWarnings([]);
      setStatusBanner(
        "Loaded a sample study week."
      );
    } catch (err) {
      setErrorBanner(
        friendlyError(err, "Couldn't load the sample week. Please try again.")
      );
    } finally {
      setSeeding(false);
    }
  };

  const isEmptyWorkspace =
    Boolean(user) &&
    !loadingData &&
    deadlines.length === 0 &&
    tasks.length === 0;

  return (
    <div className="space-y-6">
      {/* Page Header & Action Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#27272A] pb-6">
        <div>
          <p className="mb-2 text-xs tabular-nums text-zinc-400">{todayLabel} ({today})</p>
          <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Today</h1>
          <p className="mt-1 text-sm text-zinc-400">
            {lastSynced ? `Last synced ${new Date(lastSynced).toLocaleString()}` : "Sync to bring in your classes and tests."}
            {/* Google only opens its sign-in from a tap, so this reminds instead of syncing by itself. */}
            {lastSynced && today > toCalendarDate(new Date(new Date(lastSynced).getTime() + 2 * 86_400_000)) ? (
              <span className="block text-amber-200">Sync is overdue. Tap it to get new files.</span>
            ) : null}
          </p>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5">
          {isEmptyWorkspace ? (
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeedSample()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50 sm:w-auto"
            >
              {seeding ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              Load Sample Study Week
            </button>
          ) : null}

          <button
            type="button"
            disabled={!user || syncing || loadingData}
            onClick={() => void handleSyncGoogle()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#27272A] bg-[#111114] px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 text-zinc-400" />}
            {syncing ? "Syncing..." : "Sync"}
          </button>
        </div>
      </div>
      <AuthStatusBanner />

      {/* Live Status / Warning / Error Banners */}
      {statusBanner ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-3 text-xs text-zinc-200">
          <span>
            {statusBanner} {syncProgress}
          </span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="shrink-0 text-zinc-400 transition hover:text-white"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <CalendarPicks
        picks={calendarPicks}
        input={user ? { uid: user.uid, today, courses, deadlines, tasks, weaknessLogs, profile } : null}
        onChange={setCalendarPicks}
        onImported={(state) => {
          setCourses(state.courses);
          setDeadlines([...state.deadlines].sort((a, b) => (a.due_date || "").localeCompare(b.due_date || "")));
          setTasks(state.tasks);
        }}
        onError={setErrorBanner}
      />

      {errorBanner ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-900/50 bg-red-950/30 px-4 py-3 text-xs text-red-300"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="shrink-0 rounded-md border border-red-900/60 px-2.5 py-1 font-medium text-red-200 transition hover:bg-red-950/60"
          >
            Reload
          </button>
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="space-y-1.5 rounded-xl border border-amber-900/50 bg-amber-950/20 p-4 text-xs text-amber-200">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Heads up
          </div>
          {warnings.map((w, idx) => (
            <p key={`${w.deadline_id}-${idx}`} className="text-amber-100/90">
              • {w.message}
            </p>
          ))}
        </div>
      ) : null}

      {user ? (
        <TurnedInNotice
          uid={user.uid}
          items={turnedIn}
          onDone={(_, next) => setTasks(next)}
          onError={setErrorBanner}
        />
      ) : null}

      {/* Loading / Auth Gate */}
      {authLoading || loadingData ? (
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-xl border border-[#27272A] bg-[#111114]" />
          <div className="h-64 animate-pulse rounded-xl border border-[#27272A] bg-[#111114]" />
        </div>
      ) : !user ? (
        <div className="rounded-xl border border-dashed border-[#27272A] bg-[#111114] p-8 text-center">
          <Database className="mx-auto h-8 w-8 text-zinc-400" />
          <h2 className="mt-3 text-base font-semibold text-white">
            Sign in to see your plan
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
            Your reviews, missions, and deadlines are saved to your Google account. Google may warn that Cadence isn&rsquo;t verified. Tap Advanced, then Continue.
          </p>
          <p className="mt-2 text-xs text-zinc-500">
            <Link href="/privacy" className="underline underline-offset-4 hover:text-zinc-300">
              How Cadence handles your data
            </Link>
          </p>
        </div>
      ) : (
        <>
          <TimeLimit />

          {!isEmptyWorkspace && (
            <StudyToday uid={user.uid} today={today} deadlines={activeDeadlines} lastSynced={lastSynced} courses={activeCourses} />
          )}

          <FirstRunChecklist
            uid={user.uid}
            hasDeadlines={activeDeadlines.length > 0}
            hasCompletedMission={tasks.some((t) => t.status === "COMPLETED")}
            syncing={syncing}
            onSync={() => void handleSyncGoogle()}
            firstTaskHref={activeDeadlines.length > 0 ? "/study?start=1" : null}
          />

          <div id="deadlines" className="scroll-mt-20">
            <DeadlinesPostponeSection
              deadlines={activeDeadlines}
              courses={activeCourses}
              courseMap={courseMap}
              tasks={activeTasks}
              today={today}
              profileId={profileId}
              postponingId={postponingId}
              deletingId={deletingId}
              onPostponeDeadline={handlePostponeDeadline}
              onScheduleTbdDeadline={handleScheduleTbdDeadline}
              onDeleteDeadline={handleDeleteDeadline}
              onCreateDeadline={handleCreateDeadline}
            />
          </div>

          <RecentSessions />
        </>
      )}
    </div>
  );
}
