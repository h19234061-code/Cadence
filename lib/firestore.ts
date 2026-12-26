import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentReference,
  type Firestore,
} from "firebase/firestore";
import { trimHistory } from "@/lib/sessionSafety";
import { db } from "@/lib/firebase";
import { settleWrite } from "@/lib/settleWrite";
import type { GemName, ParsedWeaknessTag, TutorMode } from "@/lib/gems";
import {
  addDays,
  addToSchedule,
  buildScheduleForDeadlines,
  WEEKLY_REVIEW_PREFIX,
  type DeadlineInput,
  type ScheduleWarning,
  type StudyProfile,
  type StudyTask,
  type TaskStatus,
  type WeaknessLogInput,
} from "@/lib/scheduler";

export interface CourseRecord {
  id: string;
  name: string;
  color: string;
  active_school_year: string;
  recommended_gem: GemName;
  created_at: string;
  updated_at: string;
}

export interface DeadlineRecord extends DeadlineInput {
  /** For a posted study guide's own entry: the test it covers. */
  covers_deadline_id?: string | null;
  recommended_gem: GemName;
  is_tbd?: boolean;
  google_event_id?: string;
  /** The date Google last reported. Lets Sync tell a moved event from a date you changed here. */
  google_due_date?: string;
  created_at: string;
  updated_at: string;
}

export interface StudyTaskRecord extends StudyTask {
  created_at: string;
  updated_at: string;
}

export interface WeaknessLogRecord extends WeaknessLogInput {
  id: string;
  mistake_explanation: string;
  memory_hook: string;
  resolved: boolean;
  created_at: string;
}

export interface DashboardSnapshot {
  courses: CourseRecord[];
  deadlines: DeadlineRecord[];
  tasks: StudyTaskRecord[];
  weaknessLogs: WeaknessLogRecord[];
}

function requireDb(): Firestore {
  if (!db) {
    throw new Error("Cloud Firestore is not configured. Check your .env.local Firebase variables.");
  }
  return db;
}

function userCollection(firestore: Firestore, uid: string, name: string) {
  return collection(firestore, "users", uid, name);
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

// Firestore rejects a batch of more than 500 writes. Stay safely under that.
const MAX_BATCH_OPS = 450;

type PendingOp =
  | { kind: "set"; ref: DocumentReference; data: Record<string, unknown> }
  | { kind: "delete"; ref: DocumentReference };

/**
 * Same set/delete/commit shape as a Firestore write batch, but commits in several
 * batches when there are many writes, so a long-running account can never hit the limit.
 */
function createChunkedBatch(firestore: Firestore) {
  const ops: PendingOp[] = [];
  return {
    set(ref: DocumentReference, data: Record<string, unknown>) {
      ops.push({ kind: "set", ref, data });
    },
    delete(ref: DocumentReference) {
      ops.push({ kind: "delete", ref });
    },
    async commit(): Promise<void> {
      const writes: Promise<void>[] = [];
      for (let start = 0; start < ops.length; start += MAX_BATCH_OPS) {
        const batch = writeBatch(firestore);
        for (const op of ops.slice(start, start + MAX_BATCH_OPS)) {
          if (op.kind === "set") {
            batch.set(op.ref, op.data);
          } else {
            batch.delete(op.ref);
          }
        }
        writes.push(batch.commit());
      }
      await settleWrite(Promise.all(writes));
    },
  };
}

/** Everything about a task except its timestamps, used to skip rewriting unchanged tasks. */
function taskFingerprint(task: StudyTask): string {
  const entries = Object.entries(task as unknown as Record<string, unknown>)
    .filter(([key, value]) => key !== "created_at" && key !== "updated_at" && value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

function sortDeadlinesList(items: DeadlineRecord[]): DeadlineRecord[] {
  return [...items].sort((a, b) => {
    const aTbd = Boolean(a.is_tbd || !a.due_date);
    const bTbd = Boolean(b.is_tbd || !b.due_date);
    if (aTbd && !bTbd) return -1;
    if (!aTbd && bTbd) return 1;
    return (a.due_date || "").localeCompare(b.due_date || "");
  });
}

/**
 * Loads all courses, deadlines, study tasks, and weakness logs for a Firebase user.
 */
export async function fetchDashboardSnapshot(uid: string): Promise<DashboardSnapshot> {
  const firestore = requireDb();

  const [coursesSnap, deadlinesSnap, tasksSnap, logsSnap] = await Promise.all([
    getDocs(userCollection(firestore, uid, "courses")),
    getDocs(userCollection(firestore, uid, "deadlines")),
    getDocs(userCollection(firestore, uid, "study_tasks")),
    getDocs(userCollection(firestore, uid, "weakness_logs")),
  ]);

  const courses = coursesSnap.docs.map((d) => ({
    ...(d.data() as Omit<CourseRecord, "id">),
    id: d.id,
  }));

  const rawDeadlines = deadlinesSnap.docs.map((d) => ({
    ...(d.data() as Omit<DeadlineRecord, "id">),
    id: d.id,
  }));

  const tasks = tasksSnap.docs.map((d) => ({
    ...(d.data() as Omit<StudyTaskRecord, "id">),
    id: d.id,
  }));

  const weaknessLogs = logsSnap.docs.map((d) => ({
    ...(d.data() as Omit<WeaknessLogRecord, "id">),
    id: d.id,
  }));

  const deadlines = sortDeadlinesList(rawDeadlines);
  tasks.sort((a, b) => {
    const dateCmp = a.scheduled_date.localeCompare(b.scheduled_date);
    return dateCmp !== 0 ? dateCmp : a.priority - b.priority;
  });

  return { courses, deadlines, tasks, weaknessLogs };
}

/** Records which test a posted study guide covers. An empty value clears it. */
export async function setGuideExam(uid: string, guideDeadlineId: string, examId: string): Promise<void> {
  const ref = doc(requireDb(), "users", uid, "deadlines", guideDeadlineId);
  await settleWrite(updateDoc(ref, { covers_deadline_id: examId || null, updated_at: new Date().toISOString() }));
}

/**
 * Updates a single study task's status (PENDING / COMPLETED / ROLLED_OVER) in Firestore.
 */
export async function updateStudyTaskStatus(
  uid: string,
  taskId: string,
  status: TaskStatus
): Promise<void> {
  const firestore = requireDb();
  const ref = doc(firestore, "users", uid, "study_tasks", taskId);
  await settleWrite(updateDoc(ref, {
    status,
    updated_at: new Date().toISOString(),
  }));
}

/**
 * Persists a complete diff of study tasks (deleting removed IDs and upserting current tasks)
 * along with an optional updated deadline document. Writes are split into several batches when
 * there are many, and when `previousTasks` is given, tasks that did not change are not rewritten.
 */
export async function syncScheduleChanges(params: {
  uid: string;
  previousTaskIds: string[];
  previousTasks?: StudyTaskRecord[];
  nextTasks: StudyTask[];
  updatedDeadline?: DeadlineRecord;
}): Promise<StudyTaskRecord[]> {
  const { uid, previousTaskIds, previousTasks, nextTasks, updatedDeadline } = params;
  const firestore = requireDb();
  const batch = createChunkedBatch(firestore);
  const now = new Date().toISOString();

  const nextIdSet = new Set(nextTasks.map((t) => t.id));
  for (const prevId of previousTaskIds) {
    if (!nextIdSet.has(prevId)) {
      batch.delete(doc(firestore, "users", uid, "study_tasks", prevId));
    }
  }

  const previousById = new Map((previousTasks ?? []).map((t) => [t.id, t]));

  const stampedTasks: StudyTaskRecord[] = nextTasks.map((task) => {
    const prev = previousById.get(task.id);
    if (prev && taskFingerprint(prev) === taskFingerprint(task)) {
      return prev;
    }
    const existingTimestamps = task as Partial<StudyTaskRecord>;
    const record: StudyTaskRecord = {
      ...task,
      created_at: existingTimestamps.created_at ?? now,
      updated_at: now,
    };
    batch.set(
      doc(firestore, "users", uid, "study_tasks", record.id),
      stripUndefined(record as unknown as Record<string, unknown>)
    );
    return record;
  });

  if (updatedDeadline) {
    const stampedDeadline: DeadlineRecord = {
      ...updatedDeadline,
      updated_at: now,
    };
    batch.set(
      doc(firestore, "users", uid, "deadlines", stampedDeadline.id),
      stripUndefined(stampedDeadline as unknown as Record<string, unknown>)
    );
  }

  await settleWrite(batch.commit());
  return stampedTasks;
}

/**
 * Creates a standalone Morning Cold Review task in Cloud Firestore.
 */
export async function createColdReviewTask(params: {
  uid: string;
  courseId: string;
  scheduledDate: string;
  stageName: string;
  prompt: string;
  recommendedGem: GemName;
}): Promise<StudyTaskRecord> {
  const firestore = requireDb();
  const now = new Date().toISOString();
  const ref = doc(userCollection(firestore, params.uid, "study_tasks"));
  const task: StudyTaskRecord = {
    id: ref.id,
    deadline_id: null,
    course_id: params.courseId,
    scheduled_date: params.scheduledDate,
    stage_name: params.stageName,
    task_type: "COLD_REVIEW",
    duration_mins: 15,
    priority: 1,
    status: "PENDING",
    evening_focus: null,
    cold_review_prompt: params.prompt,
    recommended_gem: params.recommendedGem,
    level_target: null,
    level_units: 0,
    is_manual_override: true,
    rolled_over_from: null,
    due_date: null,
    is_finals_recall: false,
    created_at: now,
    updated_at: now,
  };

  const batch = createChunkedBatch(firestore);
  batch.set(ref, stripUndefined(task as unknown as Record<string, unknown>));
  await settleWrite(batch.commit());
  return task;
}

/**
 * Creates a course + deadline (either dated with full backward schedule, or TBD without tasks yet).
 */
export async function createDeadlineWithSchedule(params: {
  uid: string;
  course: CourseRecord;
  isNewCourse?: boolean;
  deadlineTitle: string;
  deadlineType: DeadlineRecord["type"];
  dueDate: string;
  isTbd?: boolean;
  googleEventId?: string;
  googleDueDate?: string;
  recommendedGem: GemName;
  notesText?: string;
  existingDeadlines: DeadlineRecord[];
  existingTasks: StudyTaskRecord[];
  weaknessLogs: WeaknessLogRecord[];
  today: string;
  profile?: StudyProfile;
}): Promise<{
  deadline: DeadlineRecord;
  tasks: StudyTaskRecord[];
  warnings: ScheduleWarning[];
}> {
  const firestore = requireDb();
  const now = new Date().toISOString();
  // The same Google item gets the same ID on every device, so it can't be imported twice.
  const deadlines = userCollection(firestore, params.uid, "deadlines");
  const dlRef = params.googleEventId
    ? doc(deadlines, `g_${params.googleEventId.replace(/[^\w-]/g, "_")}`)
    : doc(deadlines);
  let taskNumber = 0;
  const idFactory = params.googleEventId ? () => `t_${dlRef.id}_${taskNumber++}` : undefined;
  const isTbd = Boolean(params.isTbd || !params.dueDate);

  const newDeadline: DeadlineRecord = {
    id: dlRef.id,
    course_id: params.course.id,
    title: params.deadlineTitle,
    type: params.deadlineType,
    due_date: isTbd ? "" : params.dueDate,
    is_tbd: isTbd,
    google_event_id: params.googleEventId,
    google_due_date: params.googleDueDate,
    recommended_gem: params.recommendedGem,
    notes_text: params.notesText ?? null,
    created_at: now,
    updated_at: now,
  };

  const batch = createChunkedBatch(firestore);
  if (params.isNewCourse) {
    batch.set(
      doc(firestore, "users", params.uid, "courses", params.course.id),
      stripUndefined(params.course as unknown as Record<string, unknown>)
    );
  }
  batch.set(dlRef, stripUndefined(newDeadline as unknown as Record<string, unknown>));

  if (isTbd) {
    await settleWrite(batch.commit());
    return { deadline: newDeadline, tasks: params.existingTasks, warnings: [] };
  }

  const allDatedDeadlines = [...params.existingDeadlines, newDeadline].filter(
    (d) => !d.is_tbd && Boolean(d.due_date)
  );
  const scheduled = addToSchedule(newDeadline, allDatedDeadlines, params.existingTasks, {
    today: params.today,
    weaknessLogs: params.weaknessLogs,
    profile: params.profile,
    idFactory,
  });

  const existingById = new Map(params.existingTasks.map((t) => [t.id, t]));

  const stampedTasks: StudyTaskRecord[] = scheduled.tasks.map((task) => {
    const prev = existingById.get(task.id);
    if (prev && taskFingerprint(prev) === taskFingerprint(task)) {
      return prev; // unchanged, so there is nothing to rewrite
    }
    const existing = task as Partial<StudyTaskRecord>;
    const record: StudyTaskRecord = {
      ...task,
      created_at: existing.created_at ?? now,
      updated_at: now,
    };
    batch.set(
      doc(firestore, "users", params.uid, "study_tasks", record.id),
      stripUndefined(record as unknown as Record<string, unknown>)
    );
    return record;
  });

  await settleWrite(batch.commit());
  return { deadline: newDeadline, tasks: stampedTasks, warnings: scheduled.warnings };
}

/**
 * Assigns a concrete due date to a TBD deadline and builds its backward Levels 1-5 schedule.
 */
export async function scheduleTbdDeadline(params: {
  uid: string;
  deadline: DeadlineRecord;
  newDueDate: string;
  existingDeadlines: DeadlineRecord[];
  existingTasks: StudyTaskRecord[];
  weaknessLogs: WeaknessLogRecord[];
  today: string;
  profile?: StudyProfile;
}): Promise<{
  deadline: DeadlineRecord;
  tasks: StudyTaskRecord[];
  warnings: ScheduleWarning[];
}> {
  const now = new Date().toISOString();
  const updatedDeadline: DeadlineRecord = {
    ...params.deadline,
    due_date: params.newDueDate,
    is_tbd: false,
    updated_at: now,
  };

  const nextDatedDeadlines = params.existingDeadlines
    .map((d) => (d.id === updatedDeadline.id ? updatedDeadline : d))
    .filter((d) => !d.is_tbd && Boolean(d.due_date));

  const scheduled = addToSchedule(updatedDeadline, nextDatedDeadlines, params.existingTasks, {
    today: params.today,
    weaknessLogs: params.weaknessLogs,
    profile: params.profile,
  });

  const savedTasks = await syncScheduleChanges({
    uid: params.uid,
    previousTaskIds: params.existingTasks.map((t) => t.id),
    previousTasks: params.existingTasks,
    nextTasks: scheduled.tasks,
    updatedDeadline,
  });

  return { deadline: updatedDeadline, tasks: savedTasks, warnings: scheduled.warnings };
}

/**
 * Deletes a deadline and all of its associated study tasks from Cloud Firestore.
 */
/** Saves a class that has Vault material but no deadline yet. */
export async function saveCourse(uid: string, course: CourseRecord): Promise<void> {
  const batch = createChunkedBatch(requireDb());
  batch.set(
    doc(requireDb(), "users", uid, "courses", course.id),
    stripUndefined(course as unknown as Record<string, unknown>)
  );
  await settleWrite(batch.commit());
}

export async function deleteDeadlineAndTasks(params: {
  uid: string;
  deadlineId: string;
  existingTasks: StudyTaskRecord[];
  /** When given, weekly reviews of a class with no deadlines left are removed too. */
  existingDeadlines?: DeadlineRecord[];
}): Promise<StudyTaskRecord[]> {
  const firestore = requireDb();
  const batch = createChunkedBatch(firestore);
  batch.delete(doc(firestore, "users", params.uid, "deadlines", params.deadlineId));

  const removed = params.existingDeadlines?.find((d) => d.id === params.deadlineId);
  const courseKeepsDeadlines = removed
    ? (params.existingDeadlines ?? []).some(
        (d) => d.id !== removed.id && d.course_id === removed.course_id
      )
    : true;

  const remainingTasks: StudyTaskRecord[] = [];
  for (const task of params.existingTasks) {
    const isOrphanWeeklyReview =
      !courseKeepsDeadlines &&
      removed !== undefined &&
      task.course_id === removed.course_id &&
      task.deadline_id === null &&
      task.status === "PENDING" &&
      task.stage_name.startsWith(WEEKLY_REVIEW_PREFIX);

    if (task.deadline_id === params.deadlineId || isOrphanWeeklyReview) {
      batch.delete(doc(firestore, "users", params.uid, "study_tasks", task.id));
    } else {
      remainingTasks.push(task);
    }
  }

  await settleWrite(batch.commit());
  return remainingTasks;
}

/**
 * Seeds a realistic sample academic week (courses, deadlines, weakness logs, Cold Reviews,
 * and backward-scheduled evening missions) into Cloud Firestore for first-time exploration.
 */
export async function seedSampleStudyData(
  uid: string,
  today: string
): Promise<DashboardSnapshot> {
  const firestore = requireDb();
  const now = new Date().toISOString();

  const courses: CourseRecord[] = [
    {
      id: "course_calc",
      name: "AP Calculus BC",
      color: "#8B5CF6",
      active_school_year: "2026-2027",
      recommended_gem: "Math Boss Tutor",
      created_at: now,
      updated_at: now,
    },
    {
      id: "course_chem",
      name: "Organic Chemistry",
      color: "#10B981",
      active_school_year: "2026-2027",
      recommended_gem: "Science Mastery Tutor",
      created_at: now,
      updated_at: now,
    },
    {
      id: "course_econ",
      name: "Macroeconomics",
      color: "#06B6D4",
      active_school_year: "2026-2027",
      recommended_gem: "Econ & Business Strategist",
      created_at: now,
      updated_at: now,
    },
  ];

  const deadlines: DeadlineRecord[] = [
    {
      id: "dl_calc_midterm",
      course_id: "course_calc",
      title: "Integration & Series Midterm",
      type: "EXAM",
      due_date: addDays(today, 10),
      recommended_gem: "Math Boss Tutor",
      notes_text: "Integration by parts, partial fractions, Taylor series error bounds.",
      created_at: now,
      updated_at: now,
    },
    {
      id: "dl_calc_hw",
      course_id: "course_calc",
      title: "Taylor Error Bound Problem Set",
      type: "ASSIGNMENT",
      due_date: addDays(today, 2),
      recommended_gem: "Math Boss Tutor",
      notes_text: "Exercises 1-12 on alternating series & Lagrange remainder.",
      created_at: now,
      updated_at: now,
    },
    {
      id: "dl_chem_quiz",
      course_id: "course_chem",
      title: "SN1/SN2 & Stereochemistry Quiz",
      type: "QUIZ",
      due_date: addDays(today, 3),
      recommended_gem: "Science Mastery Tutor",
      notes_text: "Nucleophile strength, protic vs aprotic solvents, inversion of configuration.",
      created_at: now,
      updated_at: now,
    },
    {
      id: "dl_econ_project",
      course_id: "course_econ",
      title: "Monetary Policy Brief",
      type: "PROJECT",
      due_date: addDays(today, 6),
      recommended_gem: "Econ & Business Strategist",
      notes_text: "Analyze central bank rate response to supply-side inflation shocks.",
      created_at: now,
      updated_at: now,
    },
  ];

  const weaknessLogs: WeaknessLogRecord[] = [
    {
      id: "wl_1",
      course_id: "course_calc",
      deadline_id: "dl_calc_midterm",
      concept: "Alternating Series Error Bound",
      mistake_explanation: "Forgot to verify monotonically decreasing terms before applying |R_n| <= b_{n+1}.",
      memory_hook: "Check 2 gates first: terms shrink AND limit -> 0, then bound by next term.",
      resolved: false,
      created_at: now,
    },
    {
      id: "wl_2",
      course_id: "course_chem",
      deadline_id: "dl_chem_quiz",
      concept: "Polar Protic vs Aprotic Solvent",
      mistake_explanation: "Picked SN2 in water with a weak bulky nucleophile.",
      memory_hook: "Protic cages small anions (favors SN1); Aprotic leaves nucleophile naked (SN2).",
      resolved: false,
      created_at: now,
    },
  ];

  const coldReviews: StudyTaskRecord[] = [
    {
      id: "cold_calc_today",
      deadline_id: "dl_calc_midterm",
      course_id: "course_calc",
      scheduled_date: today,
      stage_name: "Morning Cold Review: Series Convergence",
      task_type: "COLD_REVIEW",
      duration_mins: 15,
      priority: 1,
      status: "PENDING",
      evening_focus: null,
      cold_review_prompt:
        "COLD REVIEW (AP Calculus BC — Integration & Series Midterm): Without notes, state (1) the two conditions required before applying the Alternating Series Error Bound, (2) when Ratio Test is inconclusive, and (3) integrate x*e^(2x) from memory.",
      recommended_gem: "Math Boss Tutor",
      level_target: null,
      level_units: 0,
      is_manual_override: true,
      rolled_over_from: null,
      due_date: deadlines[0].due_date,
      is_finals_recall: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: "cold_chem_today",
      deadline_id: "dl_chem_quiz",
      course_id: "course_chem",
      scheduled_date: today,
      stage_name: "Morning Cold Review: SN1 vs SN2",
      task_type: "COLD_REVIEW",
      duration_mins: 10,
      priority: 1,
      status: "PENDING",
      evening_focus: null,
      cold_review_prompt:
        "COLD REVIEW (Organic Chemistry — SN1/SN2 Quiz): From memory, compare SN1 vs SN2 across (1) rate law order, (2) stereochemical outcome, and (3) why polar aprotic solvents accelerate SN2.",
      recommended_gem: "Science Mastery Tutor",
      level_target: null,
      level_units: 0,
      is_manual_override: true,
      rolled_over_from: null,
      due_date: deadlines[2].due_date,
      is_finals_recall: false,
      created_at: now,
      updated_at: now,
    },
  ];

  const scheduled = buildScheduleForDeadlines(deadlines, {
    today,
    weaknessLogs,
    existingTasks: coldReviews,
  });

  const tasks: StudyTaskRecord[] = scheduled.tasks.map((task) => ({
    ...task,
    created_at: now,
    updated_at: now,
  }));

  const batch = createChunkedBatch(firestore);
  for (const c of courses) {
    batch.set(
      doc(firestore, "users", uid, "courses", c.id),
      stripUndefined(c as unknown as Record<string, unknown>)
    );
  }
  for (const d of deadlines) {
    batch.set(
      doc(firestore, "users", uid, "deadlines", d.id),
      stripUndefined(d as unknown as Record<string, unknown>)
    );
  }
  for (const w of weaknessLogs) {
    batch.set(
      doc(firestore, "users", uid, "weakness_logs", w.id),
      stripUndefined(w as unknown as Record<string, unknown>)
    );
  }
  for (const t of tasks) {
    batch.set(
      doc(firestore, "users", uid, "study_tasks", t.id),
      stripUndefined(t as unknown as Record<string, unknown>)
    );
  }
  await settleWrite(batch.commit());

  return { courses, deadlines, tasks, weaknessLogs };
}

export interface ChatMessageRecord {
  id: string;
  role: "user" | "model";
  text: string;
  created_at: string;
  level?: number;
  streak?: number;
  streakTarget?: number;
  hasYellowCard?: boolean;
  yellowCardReason?: string | null;
  savedWeaknessCount?: number;
  attachmentNames?: string[];
}

export interface ChatSessionRecord {
  id: string;
  task_id: string | null;
  gem_type: GemName;
  current_level: number;
  current_streak: number;
  active_mode: TutorMode;
  notes_text: string;
  messages_json: ChatMessageRecord[];
  created_at: string;
  updated_at: string;
}

/**
 * Loads a persisted tutoring chat session from Cloud Firestore if present.
 */
export async function fetchChatSession(
  uid: string,
  sessionId: string
): Promise<ChatSessionRecord | null> {
  const firestore = requireDb();
  const snap = await getDoc(doc(firestore, "users", uid, "chat_sessions", sessionId));
  if (!snap.exists()) {
    return null;
  }
  return {
    ...(snap.data() as Omit<ChatSessionRecord, "id">),
    id: snap.id,
  };
}

/**
 * Persists the current tutoring chat session (messages, level, streak, mode, notes) to Firestore.
 */
export async function saveChatSession(
  uid: string,
  session: ChatSessionRecord
): Promise<ChatSessionRecord> {
  const firestore = requireDb();
  const now = new Date().toISOString();
  const nextSession: ChatSessionRecord = {
    ...session,
    messages_json: trimHistory(session.messages_json),
    updated_at: now,
  };
  await settleWrite(setDoc(
    doc(firestore, "users", uid, "chat_sessions", nextSession.id),
    stripUndefined(nextSession as unknown as Record<string, unknown>)
  ));
  return nextSession;
}

/** Saves only the notes, so an old tab can't overwrite newer messages or your level. */
export async function saveSessionNotes(uid: string, sessionId: string, notes: string): Promise<void> {
  const ref = doc(requireDb(), "users", uid, "chat_sessions", sessionId);
  await settleWrite(updateDoc(ref, { notes_text: notes }));
}

/**
 * Wipes a tutoring chat session back to Level 1, Streak 0, and empty messages in Firestore.
 */
export async function resetChatSession(params: {
  uid: string;
  sessionId: string;
  taskId: string | null;
  gemType: GemName;
  activeMode: TutorMode;
  notesText?: string;
}): Promise<ChatSessionRecord> {
  const now = new Date().toISOString();
  const wiped: ChatSessionRecord = {
    id: params.sessionId,
    task_id: params.taskId,
    gem_type: params.gemType,
    current_level: 1,
    current_streak: 0,
    active_mode: params.activeMode,
    notes_text: params.notesText ?? "",
    messages_json: [],
    created_at: now,
    updated_at: now,
  };
  return saveChatSession(params.uid, wiped);
}

/**
 * Loads all logged weaknesses for a user sorted newest first.
 */
export async function fetchWeaknessLogs(uid: string): Promise<WeaknessLogRecord[]> {
  const firestore = requireDb();
  const snap = await getDocs(userCollection(firestore, uid, "weakness_logs"));
  const items = snap.docs.map((d) => ({
    ...(d.data() as Omit<WeaknessLogRecord, "id">),
    id: d.id,
  }));
  items.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return items;
}

/**
 * Auto-saves newly diagnosed `[WEAKNESS_LOG: ...]` tags into Cloud Firestore.
 */
export async function addWeaknessLogs(params: {
  uid: string;
  courseId: string;
  deadlineId?: string | null;
  entries: ParsedWeaknessTag[];
}): Promise<WeaknessLogRecord[]> {
  if (params.entries.length === 0) return [];
  const firestore = requireDb();
  const batch = createChunkedBatch(firestore);
  const now = new Date().toISOString();

  const created: WeaknessLogRecord[] = params.entries.map((entry) => {
    const ref = doc(userCollection(firestore, params.uid, "weakness_logs"));
    const record: WeaknessLogRecord = {
      id: ref.id,
      course_id: params.courseId,
      deadline_id: params.deadlineId ?? null,
      concept: entry.concept,
      mistake_explanation: entry.mistake_explanation,
      memory_hook: entry.memory_hook,
      resolved: false,
      created_at: now,
    };
    batch.set(ref, stripUndefined(record as unknown as Record<string, unknown>));
    return record;
  });

  await settleWrite(batch.commit());
  return created;
}

/**
 * Marks a weakness log entry resolved or active again in Cloud Firestore.
 */
export async function toggleWeaknessLogResolved(
  uid: string,
  logId: string,
  resolved: boolean
): Promise<void> {
  const firestore = requireDb();
  await settleWrite(updateDoc(doc(firestore, "users", uid, "weakness_logs", logId), {
    resolved,
  }));
}
