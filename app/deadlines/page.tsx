"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import { CalendarPicks } from "@/components/CalendarPicks";
import { TurnedInNotice } from "@/components/TurnedInNotice";
import { GuideExamPicker } from "@/components/GuideExamPicker";
import { DeadlinesPostponeSection } from "@/components/dashboard/DeadlinesPostponeSection";
import { pickCourseColor } from "@/lib/courseColors";
import { currentSchoolYear } from "@/lib/schoolYear";
import { friendlyError } from "@/lib/friendlyError";
import { suggestTypeFromTitle } from "@/lib/classify";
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
import { UnscheduledPanel } from "@/components/dashboard/UnscheduledPanel";
import type { GemName } from "@/lib/gems";
import {
  describeSyncResult,
  GoogleSyncError,
  type CalendarPick,
  syncGoogleCalendarAndClassroom,
} from "@/lib/googleSync";
import {
  DEFAULT_STUDY_PROFILE_ID,
  getStudyProfile,
  rescheduleDeadline,
  type DeadlineType,
  type StudyProfile,
  type StudyProfileId,
  type ScheduleWarning,
} from "@/lib/scheduler";
import { addIgnoredEventIds, eventIdsToIgnore, fetchStudyProfileId } from "@/lib/settings";
import { markSynced, useLastSynced, useSyncProgress } from "@/lib/syncState";
import { useTodayIsoDate } from "@/lib/useToday";

function startWindows(profile: StudyProfile) {
  const days = profile.lookbackDays;
  return [
    { type: "Quiz", window: `Starts ${days.QUIZ} days before it's due` },
    { type: "Exam", window: `Starts ${days.EXAM} days before it's due` },
    { type: "Midterm or final", window: `Starts ${days.FINAL} days before it's due` },
    { type: "Assignment", window: `Starts ${days.ASSIGNMENT} days before it's due` },
    { type: "Project", window: "Starts right away" },
  ];
}

function levelStages(profile: StudyProfile) {
  const stages = [
    { day: "Day 1", stage: "Concept overview, Levels 1 and 2" },
    { day: "Day 2", stage: "Level 3: standard problems" },
    { day: "Day 3", stage: "Level 4: traps and edge cases" },
    { day: "Day 4", stage: "Level 5: putting it all together" },
    { day: "Day 5 on", stage: "Mixed practice and drills" },
  ];
  if (profile.timedPracticeExam) {
    stages.push({ day: "A few days out", stage: "A full timed practice exam, no notes" });
  }
  stages.push({ day: "Night before", stage: "Practice test and a review of your weak spots" });
  if (profile.weeklyReviewMinutes > 0) {
    stages.push({
      day: "Every week",
      stage: `A ${profile.weeklyReviewMinutes}-minute review for each class`,
    });
  }
  return stages;
}

export default function DeadlinesPage() {
  const { user } = useAuth();
  const today = useTodayIsoDate();
  const lastSynced = useLastSynced(user?.uid);

  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [deadlines, setDeadlines] = useState<DeadlineRecord[]>([]);
  const [tasks, setTasks] = useState<StudyTaskRecord[]>([]);
  const [weaknessLogs, setWeaknessLogs] = useState<WeaknessLogRecord[]>([]);
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [postponingId, setPostponingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [calendarPicks, setCalendarPicks] = useState<CalendarPick[]>([]);
  const [turnedIn, setTurnedIn] = useState<DeadlineRecord[]>([]);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<ScheduleWarning[]>([]);
  const syncProgress = useSyncProgress();
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [profileId, setProfileId] = useState<StudyProfileId>(DEFAULT_STUDY_PROFILE_ID);
  const profile = getStudyProfile(profileId);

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
        setCourses(snap.courses);
        setDeadlines(snap.deadlines);
        setTasks(snap.tasks);
        setWeaknessLogs(snap.weaknessLogs);
        setErrorBanner(null);
        setLoadedUid(user.uid);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(friendlyError(err, "Couldn't load your deadlines. Please try again."));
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
  const courseMap = useMemo(
    () => new Map(activeCourses.map((c) => [c.id, c])),
    [activeCourses]
  );

  const handlePostponeDeadline = async (deadline: DeadlineRecord, newDueDate: string) => {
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
        is_tbd: false,
        updated_at: new Date().toISOString(),
      };
      const nextDeadlines = latest.deadlines
        .map((d) => (d.id === deadline.id ? updatedDeadline : d))
        .filter((d) => !d.is_tbd && Boolean(d.due_date));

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

      setDeadlines((prev) => prev.map((d) => (d.id === deadline.id ? updatedDeadline : d)));
      setTasks(savedTasks);
      setWarnings(rebuilt.warnings);
      setStatusBanner(
        `Moved "${deadline.title}" to ${newDueDate} and rebuilt ${rebuilt.generatedCount} task(s).`
      );
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't change that date. Please try again."));
    } finally {
      setPostponingId(null);
    }
  };

  const handleScheduleTbd = async (deadline: DeadlineRecord, newDueDate: string) => {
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
      const res = await scheduleTbdDeadline({
        uid: user.uid,
        deadline: current,
        newDueDate,
        existingDeadlines: latest.deadlines,
        existingTasks: latest.tasks,
        weaknessLogs: latest.weaknessLogs,
        today,
        profile,
      });
      setDeadlines((prev) => prev.map((d) => (d.id === deadline.id ? res.deadline : d)));
      setTasks(res.tasks);
      setWarnings(res.warnings);
      setStatusBanner(
        `Set "${res.deadline.title}" for ${newDueDate} and built your study plan.`
      );
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't set that date. Please try again."));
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
      // Saved data, not the screen: another tab or device may have changed the plan.
      const latest = await fetchDashboardSnapshot(user.uid);
      const current = latest.deadlines.find((d) => d.id === deadline.id);
      if (!current) {
        setErrorBanner("That deadline was removed on another device. Reload to see the latest.");
        return;
      }
      const remainingTasks = await deleteDeadlineAndTasks({
        uid: user.uid,
        deadlineId: deadline.id,
        existingTasks: latest.tasks,
        existingDeadlines: latest.deadlines,
      });
      setDeadlines((prev) => prev.filter((d) => d.id !== deadline.id));
      setTasks(remainingTasks);
      if (deadline.google_event_id) {
        void addIgnoredEventIds(user.uid, eventIdsToIgnore(deadline.google_event_id)).catch(
          () => {}
        );
      }
      setStatusBanner(
        deadline.google_event_id
          ? `Deleted "${deadline.title}" and its tasks. Sync won't add it back.`
          : `Deleted "${deadline.title}" and its tasks.`
      );
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't delete that deadline. Please try again."));
    } finally {
      setDeletingId(null);
    }
  };

  const changeTypes = async (targets: DeadlineRecord[], type: DeadlineType) => {
    if (!user || targets.length === 0) return;
    setPostponingId(targets[0].id);
    setErrorBanner(null);
    setStatusBanner(null);
    const found: ScheduleWarning[] = [];
    try {
      const latest = await fetchDashboardSnapshot(user.uid);
      let list = latest.deadlines;
      let current = latest.tasks;
      for (const { id } of targets) {
        const target = list.find((d) => d.id === id);
        if (!target) continue;
        const updated: DeadlineRecord = { ...target, type, updated_at: new Date().toISOString() };
        const nextList = list.map((d) => (d.id === target.id ? updated : d));
        let nextTasks: Parameters<typeof syncScheduleChanges>[0]["nextTasks"] = current;
        // Past or undated deadlines only get the new label, so their sessions stay as they are.
        if (!updated.is_tbd && updated.due_date && updated.due_date >= today) {
          const rebuilt = rescheduleDeadline(target, updated, current, {
            today,
            deadlines: nextList.filter((d) => !d.is_tbd && Boolean(d.due_date)),
            weaknessLogs: latest.weaknessLogs,
            profile,
          });
          nextTasks = rebuilt.tasks;
          found.push(...rebuilt.warnings);
        }
        current = await syncScheduleChanges({
          uid: user.uid,
          previousTaskIds: current.map((t) => t.id),
          previousTasks: current,
          nextTasks,
          updatedDeadline: updated,
        });
        list = nextList;
        setDeadlines(list);
        setTasks(current);
      }
      setWarnings(found);
      setStatusBanner(`Updated ${targets.length === 1 ? `"${targets[0].title}"` : `${targets.length} deadlines`}.`);
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't change the type. Please try again."));
    } finally {
      setPostponingId(null);
    }
  };

  const mislabeled = activeDeadlines.filter(
    (d) =>
      d.type === "EXAM" &&
      suggestTypeFromTitle(d.title) === "FINAL" &&
      (!d.due_date || d.due_date >= today)
  );

  const handleSyncGoogle = async () => {
    if (!user) return;
    setSyncingGoogle(true);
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
      setDeadlines(result.deadlines);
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
        isTbd: payload.isTbd,
        recommendedGem: payload.recommendedGem,
        existingDeadlines: latest.deadlines,
        existingTasks: latest.tasks,
        weaknessLogs: latest.weaknessLogs,
        today,
        profile,
      });

      setCourses(existingCourse ? latest.courses : [...latest.courses, course]);
      setDeadlines([...latest.deadlines, created.deadline]);
      setTasks(created.tasks);
      setWarnings(created.warnings);
      setStatusBanner(
        payload.isTbd
          ? `Added "${created.deadline.title}" to your no-date list.`
          : `Added "${created.deadline.title}" (due ${created.deadline.due_date}) and built your study plan.`
      );
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't add that deadline. Please try again."));
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#27272A] pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Deadlines
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Everything that&rsquo;s due, and the plan that gets you ready for it.
        </p>
      </div>

      <AuthStatusBanner />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#111114] p-5">
        <div className="space-y-1">
          <h2 className="text-sm font-medium text-white">Google Calendar and Classroom</h2>
          <p className="text-xs text-zinc-400">
            Pulls in the next 30 days of events and your Classroom assignments. Anything without a
            date waits in your no-date list.
          </p>
          <p className="text-xs text-zinc-500">
            {lastSynced
              ? `Last synced ${new Date(lastSynced).toLocaleString("en-US", {
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}`
              : "Not synced yet"}
          </p>
        </div>
        <button
          type="button"
          disabled={syncingGoogle || !user}
          onClick={() => void handleSyncGoogle()}
          className="inline-flex items-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
        >
          {syncingGoogle ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Syncing...
            </>
          ) : (
            <>
              <CalendarClock className="h-4 w-4" />
              Sync now
            </>
          )}
        </button>
      </div>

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
          setDeadlines(state.deadlines);
          setTasks(state.tasks);
        }}
        onError={setErrorBanner}
      />

      {errorBanner ? (
        <div
          role="alert"
          className="rounded-xl border border-red-900/50 bg-red-950/30 px-4 py-3 text-xs text-red-300"
        >
          {errorBanner}
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="space-y-1 rounded-xl border border-amber-900/50 bg-amber-950/20 p-4 text-xs text-amber-200">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Heads up
          </div>
          {warnings.map((w, idx) => (
            <p key={`${w.deadline_id}-${idx}`} className="text-amber-100/90">
              {w.message}
            </p>
          ))}
        </div>
      ) : null}

      {user ? (
        <>
          <TurnedInNotice
            uid={user.uid}
            items={turnedIn}
            onDone={(_, next) => setTasks(next)}
            onError={setErrorBanner}
          />
          <GuideExamPicker
            uid={user.uid}
            today={today}
            deadlines={activeDeadlines}
            courseMap={courseMap}
            onChange={(guideId, examId) =>
              setDeadlines((prev) =>
                prev.map((d) => (d.id === guideId ? { ...d, covers_deadline_id: examId || null } : d))
              )
            }
            onError={setErrorBanner}
          />
        </>
      ) : null}

      {user ? <UnscheduledPanel tasks={tasks} deadlines={deadlines} today={today} /> : null}

      {!loading && mislabeled.length > 0 ? (
        <button
          type="button"
          disabled={postponingId !== null || deletingId !== null}
          onClick={() => void changeTypes(mislabeled, "FINAL")}
          className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 disabled:opacity-50"
        >
          Fix {mislabeled.length} {mislabeled.length === 1 ? "midterm" : "midterms"} saved as Exam
        </button>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] p-10 text-xs text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
          Loading your deadlines...
        </div>
      ) : user ? (
        <DeadlinesPostponeSection
          onChangeType={(deadline, type) => void changeTypes([deadline], type)}
          deadlines={activeDeadlines}
          courses={activeCourses}
          courseMap={courseMap}
          tasks={activeTasks}
          today={today}
          profileId={profileId}
          postponingId={postponingId}
          deletingId={deletingId}
          onPostponeDeadline={handlePostponeDeadline}
          onScheduleTbdDeadline={handleScheduleTbd}
          onDeleteDeadline={handleDeleteDeadline}
          onCreateDeadline={handleCreateDeadline}
        />
      ) : null}

      <section className="rounded-xl border border-[#27272A] bg-[#111114] p-5">
        <h2 className="text-sm font-semibold text-white">How your plan is built</h2>
        <p className="mt-1 text-xs text-zinc-400">
          Cadence works backward from each due date. Your plan is set to {profile.label}: at most{" "}
          {profile.maxTasksPerDay} sessions and {profile.maxLevelsPerDay} new levels a night. You can change this in Settings.
        </p>

        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-xs font-medium text-zinc-300">When studying starts</h3>
            <div className="space-y-2">
              {startWindows(profile).map((item) => (
                <div
                  key={item.type}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#27272A] bg-[#09090B] px-3.5 py-2.5 text-xs"
                >
                  <span className="font-medium text-zinc-200">{item.type}</span>
                  <span className="text-zinc-400">{item.window}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="mb-2 text-xs font-medium text-zinc-300">What each day covers</h3>
            <div className="space-y-2">
              {levelStages(profile).map((item) => (
                <div
                  key={item.day}
                  className="flex items-center gap-3 rounded-lg border border-[#27272A] bg-[#09090B] px-3.5 py-2.5 text-xs"
                >
                  <span className="w-24 shrink-0 text-zinc-500">{item.day}</span>
                  <span className="text-zinc-200">{item.stage}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
