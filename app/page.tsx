"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  Database,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import { ColdReviewSection } from "@/components/dashboard/ColdReviewSection";
import { DeadlinesPostponeSection } from "@/components/dashboard/DeadlinesPostponeSection";
import { EveningMissionsSection } from "@/components/dashboard/EveningMissionsSection";
import {
  createColdReviewTask,
  createDeadlineWithSchedule,
  fetchDashboardSnapshot,
  seedSampleStudyData,
  syncScheduleChanges,
  updateStudyTaskStatus,
  type CourseRecord,
  type DeadlineRecord,
  type StudyTaskRecord,
  type WeaknessLogRecord,
} from "@/lib/firestore";
import type { GemName } from "@/lib/gems";
import {
  addDays,
  diffDays,
  isEveningTask,
  rescheduleDeadline,
  rolloverMissedTasks,
  toCalendarDate,
  type DeadlineType,
  type ScheduleWarning,
} from "@/lib/scheduler";

const subscribeNoop = () => () => {};

function useTodayIsoDate(): string {
  return useSyncExternalStore(
    subscribeNoop,
    () => toCalendarDate(new Date()),
    () => "2026-12-14"
  );
}

function useTodayLabel(): string {
  return useSyncExternalStore(
    subscribeNoop,
    () =>
      new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
      }).format(new Date()),
    () => "Today"
  );
}

export default function DailyDashboardPage() {
  const { user, loading: authLoading } = useAuth();
  const today = useTodayIsoDate();
  const todayLabel = useTodayLabel();

  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineRecord[]>([]);
  const [tasks, setTasks] = useState<StudyTaskRecord[]>([]);
  const [weaknessLogs, setWeaknessLogs] = useState<WeaknessLogRecord[]>([]);

  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [rollingOver, setRollingOver] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [postponingId, setPostponingId] = useState<string | null>(null);

  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<ScheduleWarning[]>([]);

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
          err instanceof Error ? err.message : "Failed to load Cloud Firestore study data."
        );
        setLoadedUid(user.uid);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  const loadingData = Boolean(user) && loadedUid !== user?.uid;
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

  // Standalone Morning Cold Review cards (today's + any pending cold reviews)
  const coldReviews = useMemo(
    () =>
      activeTasks.filter(
        (t) =>
          t.task_type === "COLD_REVIEW" &&
          t.status !== "ROLLED_OVER" &&
          (t.scheduled_date === today || t.status === "PENDING")
      ),
    [activeTasks, today]
  );

  // Today's active Evening Study Missions
  const todayEveningMissions = useMemo(
    () =>
      activeTasks.filter(
        (t) => t.scheduled_date === today && isEveningTask(t)
      ),
    [activeTasks, today]
  );

  // 14d & 30d Finals Boss Recall count
  const recallCounts = useMemo(() => {
    const active = activeTasks.filter(
      (t) => t.is_finals_recall && t.status === "PENDING"
    );
    return {
      recall14: active.filter((t) => t.stage_name.startsWith("14-Day")).length,
      recall30: active.filter((t) => t.stage_name.startsWith("30-Day")).length,
    };
  }, [activeTasks]);

  const handleToggleTaskStatus = async (task: StudyTaskRecord) => {
    if (!user) return;
    const nextStatus = task.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    setBusyTaskId(task.id);
    setErrorBanner(null);
    try {
      await updateStudyTaskStatus(user.uid, task.id, nextStatus);
      setTasks((prev) =>
        prev.map((item) =>
          item.id === task.id ? { ...item, status: nextStatus } : item
        )
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Could not update task status."
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleCreateColdReview = async (payload: {
    courseId: string;
    stageName: string;
    prompt: string;
    recommendedGem: GemName;
  }) => {
    if (!user) return;
    setErrorBanner(null);
    try {
      const created = await createColdReviewTask({
        uid: user.uid,
        courseId: payload.courseId,
        scheduledDate: today,
        stageName: payload.stageName,
        prompt: payload.prompt,
        recommendedGem: payload.recommendedGem,
      });
      setTasks((prev) => [created, ...prev]);
      setStatusBanner(`Added Morning Cold Review "${created.stage_name}".`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to save Cold Review."
      );
    }
  };

  const handleMissedTodayRollover = async () => {
    if (!user) return;
    setRollingOver(true);
    setErrorBanner(null);
    setStatusBanner(null);

    try {
      const hasPastMissed = tasks.some(
        (t) =>
          t.status === "PENDING" &&
          isEveningTask(t) &&
          diffDays(t.scheduled_date, today) > 0
      );
      const hasTodayPending = tasks.some(
        (t) =>
          t.status === "PENDING" &&
          isEveningTask(t) &&
          t.scheduled_date === today
      );

      // If past missed tasks exist and today has no pending tasks, roll them onto today.
      // If today still has incomplete pending tasks, "Missed Today" rolls today + past forward starting tomorrow.
      const effectiveAnchor =
        hasPastMissed && !hasTodayPending ? today : addDays(today, 1);

      const result = rolloverMissedTasks(tasks, {
        today: effectiveAnchor,
        deadlines,
      });

      if (result.rolledOverCount === 0) {
        setStatusBanner("No uncompleted tasks to roll over right now.");
        setWarnings([]);
        return;
      }

      const saved = await syncScheduleChanges({
        uid: user.uid,
        previousTaskIds: tasks.map((t) => t.id),
        nextTasks: result.tasks,
      });

      setTasks(saved);
      setWarnings(result.warnings);
      setStatusBanner(
        `Rolled over ${result.rolledOverCount} missed task(s) starting ${effectiveAnchor} (max 2 rolled-over/day & max 3 evening tasks/day).`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to run rollover pass."
      );
    } finally {
      setRollingOver(false);
    }
  };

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
        updated_at: new Date().toISOString(),
      };

      const nextDeadlines = deadlines
        .map((d) => (d.id === deadline.id ? updatedDeadline : d))
        .sort((a, b) => a.due_date.localeCompare(b.due_date));

      const rebuilt = rescheduleDeadline(deadline, updatedDeadline, tasks, {
        today,
        deadlines: nextDeadlines,
        weaknessLogs,
      });

      const savedTasks = await syncScheduleChanges({
        uid: user.uid,
        previousTaskIds: tasks.map((t) => t.id),
        nextTasks: rebuilt.tasks,
        updatedDeadline,
      });

      setDeadlines(nextDeadlines);
      setTasks(savedTasks);
      setWarnings(rebuilt.warnings);
      setStatusBanner(
        `Postponed "${deadline.title}" to ${newDueDate}: preserved ${rebuilt.preservedCount} completed/locked record(s) and rebuilt ${rebuilt.generatedCount} uncompleted task(s).`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to postpone deadline."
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
      const now = new Date().toISOString();
      const existingCourse = payload.courseId
        ? courses.find((c) => c.id === payload.courseId)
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
        recommendedGem: payload.recommendedGem,
        existingDeadlines: deadlines,
        existingTasks: tasks,
        weaknessLogs,
        today,
      });

      if (!existingCourse) {
        setCourses((prev) => [...prev, course]);
      }
      setDeadlines((prev) =>
        [...prev, created.deadline].sort((a, b) =>
          a.due_date.localeCompare(b.due_date)
        )
      );
      setTasks(created.tasks);
      setStatusBanner(
        `Scheduled "${created.deadline.title}" (due ${created.deadline.due_date}) into Cloud Firestore.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to create deadline."
      );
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
        "Loaded sample courses, Morning Cold Reviews, Evening Study Missions, and upcoming deadlines into Cloud Firestore."
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to seed sample data."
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
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-400">
            <span className="rounded-md border border-[#27272A] bg-[#111114] px-2.5 py-1 font-mono text-xs tabular-nums text-zinc-300">
              {todayLabel} ({today})
            </span>
            <span className="text-zinc-600">•</span>
            <span>Cognitive Cap: 3 Evening Missions</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Daily Dashboard
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Morning Cold Review followed by class-grouped Evening Study Missions.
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
            disabled={!user || rollingOver || loadingData}
            onClick={() => void handleMissedTodayRollover()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#27272A] bg-[#111114] px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            title="Rolls uncompleted tasks forward"
          >
            {rollingOver ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-zinc-400" />
            )}
            Missed Today / Rollover
          </button>
        </div>
      </div>
      <AuthStatusBanner />

      {/* Live Status / Warning / Error Banners */}
      {statusBanner ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-xs text-cyan-100">
          <span>{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-cyan-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {errorBanner ? (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {errorBanner}
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Schedule Guardrail Alerts
          </div>
          {warnings.map((w, idx) => (
            <p key={`${w.deadline_id}-${idx}`} className="text-amber-100/90">
              • {w.message}
            </p>
          ))}
        </div>
      ) : null}

      {/* Loading / Auth Gate */}
      {authLoading || loadingData ? (
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.02]" />
          <div className="h-64 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.02]" />
        </div>
      ) : !user ? (
        <div className="rounded-2xl border border-dashed border-white/[0.12] bg-[#0d121c]/80 p-8 text-center">
          <Database className="mx-auto h-8 w-8 text-cyan-400" />
          <h2 className="mt-3 text-base font-semibold text-white">
            Sign in to load your Cloud Firestore Daily Dashboard
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
            Your Morning Cold Review cards, Evening Study Missions, Rollover queue, and Deadline schedules sync securely per student account.
          </p>
        </div>
      ) : (
        <>
          {/* Top Section: Standalone Morning Cold Review Cards */}
          <ColdReviewSection
            coldReviews={coldReviews}
            courseMap={courseMap}
            busyTaskId={busyTaskId}
            onToggleStatus={handleToggleTaskStatus}
            onCreateColdReview={handleCreateColdReview}
          />

          {/* Main Grid: Evening Study Missions Grouped by Class + Finals Recall Sidebar */}
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <EveningMissionsSection
                todayMissions={todayEveningMissions}
                courseMap={courseMap}
                busyTaskId={busyTaskId}
                onToggleStatus={handleToggleTaskStatus}
              />
            </div>

            <aside className="space-y-4">
              <div className="rounded-xl border border-[#27272A] bg-[#111114] p-6">
                <div className="mb-3 flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-zinc-400" />
                  <h2 className="text-sm font-medium text-white">Finals Boss Recall</h2>
                </div>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Every Quiz, Exam, and Final automatically schedules{" "}
                  <span className="font-mono tabular-nums text-zinc-200">+14d</span> and{" "}
                  <span className="font-mono tabular-nums text-zinc-200">+30d</span> spaced recall
                  tasks targeting active weakness logs.
                </p>
                <div className="mt-4 space-y-2 border-t border-[#27272A] pt-3 text-xs">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span>+14-Day Boss Recall</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      {recallCounts.recall14} queued
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-zinc-400">
                    <span>+30-Day Boss Recall</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      {recallCounts.recall30} queued
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-zinc-400">
                    <span>Active Weakness Logs</span>
                    <span className="font-mono tabular-nums text-zinc-200">
                      {activeWeaknessLogs.filter((w) => !w.resolved).length} open
                    </span>
                  </div>
                </div>
              </div>
            </aside>
          </div>

          {/* Deadlines with Inline "Postpone Exam" Date Picker */}
          <DeadlinesPostponeSection
            deadlines={activeDeadlines}
            courses={activeCourses}
            courseMap={courseMap}
            tasks={activeTasks}
            today={today}
            postponingId={postponingId}
            deletingId={null}
            onPostponeDeadline={handlePostponeDeadline}
            onScheduleTbdDeadline={async () => {}}
            onDeleteDeadline={async () => {}}
            onCreateDeadline={handleCreateDeadline}
          />
        </>
      )}
    </div>
  );
}
