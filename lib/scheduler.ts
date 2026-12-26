import type { GemName } from "./gems";

export type DeadlineType = "QUIZ" | "EXAM" | "FINAL" | "PROJECT" | "ASSIGNMENT";
export type TaskType = "STUDY" | "COLD_REVIEW" | "PROJECT" | "HW" | "FINALS_PREP";
export type TaskStatus = "PENDING" | "COMPLETED" | "ROLLED_OVER";

export const MAX_LEVELS_PER_DAY = 2;
export const MAX_TASKS_PER_DAY = 3;
export const MAX_ROLLOVER_PER_DAY = 2;

export const LOOKBACK_DAYS: Record<DeadlineType, number> = {
  QUIZ: 4,
  EXAM: 7,
  FINAL: 12,
  PROJECT: 0, // Immediate start from today
  ASSIGNMENT: 2,
};

export type StudyProfileId = "standard" | "college" | "intense";

/**
 * How much studying the plan asks for. "standard" reproduces the original behavior exactly.
 * Every number the planner used to hard-code now comes from the active profile.
 */
export interface StudyProfile {
  id: StudyProfileId;
  label: string;
  description: string;
  /** How many days before the due date studying starts, per deadline type. */
  lookbackDays: Record<DeadlineType, number>;
  /** Multiplier applied to every study session's length. */
  durationFactor: number;
  maxTasksPerDay: number;
  /** Hard ceiling on planned minutes per day. */
  maxMinutesPerDay: number;
  maxLevelsPerDay: number;
  maxRolloverPerDay: number;
  /** Length of the recurring weekly review for each class (0 turns it off). */
  weeklyReviewMinutes: number;
  /** Adds a full timed practice exam to long exam and final windows. */
  timedPracticeExam: boolean;
}

export const STUDY_PROFILES: Record<StudyProfileId, StudyProfile> = {
  standard: {
    id: "standard",
    label: "Standard",
    description: "Lighter plan: shorter windows and sessions of about 45 minutes.",
    lookbackDays: LOOKBACK_DAYS,
    durationFactor: 1,
    maxTasksPerDay: MAX_TASKS_PER_DAY,
    maxMinutesPerDay: 180,
    maxLevelsPerDay: MAX_LEVELS_PER_DAY,
    maxRolloverPerDay: MAX_ROLLOVER_PER_DAY,
    weeklyReviewMinutes: 0,
    timedPracticeExam: false,
  },
  college: {
    id: "college",
    label: "College",
    description:
      "Built for demanding university courses: earlier starts, longer sessions, a weekly review for every class, and a timed practice exam.",
    lookbackDays: { QUIZ: 5, EXAM: 14, FINAL: 21, PROJECT: 0, ASSIGNMENT: 3 },
    durationFactor: 1.5,
    maxTasksPerDay: 4,
    maxMinutesPerDay: 240,
    // Several classes each need their own five levels. A lower cap here only made sessions
    // fail to fit, so the nightly session limit is the real limit.
    maxLevelsPerDay: 4,
    maxRolloverPerDay: 3,
    weeklyReviewMinutes: 75,
    timedPracticeExam: true,
  },
  intense: {
    id: "intense",
    label: "Intense",
    description:
      "For finals season or the hardest courses: the longest lead times, 90-minute sessions, and up to five sessions a night.",
    lookbackDays: { QUIZ: 7, EXAM: 21, FINAL: 28, PROJECT: 0, ASSIGNMENT: 4 },
    durationFactor: 2,
    maxTasksPerDay: 5,
    maxMinutesPerDay: 300,
    maxLevelsPerDay: 5,
    maxRolloverPerDay: 3,
    weeklyReviewMinutes: 90,
    timedPracticeExam: true,
  },
};

/** What the app uses when a person has not chosen yet. */
export const DEFAULT_STUDY_PROFILE_ID: StudyProfileId = "standard";

export function getStudyProfile(id?: StudyProfileId | null): StudyProfile {
  return STUDY_PROFILES[id ?? DEFAULT_STUDY_PROFILE_ID] ?? STUDY_PROFILES[DEFAULT_STUDY_PROFILE_ID];
}

/** Scales a base session length by the profile, in 5-minute steps, never above 2 hours. */
function scaleMinutes(base: number, profile: StudyProfile): number {
  return Math.min(120, Math.round((base * profile.durationFactor) / 5) * 5);
}

export interface DeadlineInput {
  id: string;
  course_id: string;
  title: string;
  type: DeadlineType;
  due_date: string;
  recommended_gem?: GemName;
  notes_text?: string | null;
}

export interface WeaknessLogInput {
  id?: string;
  course_id: string;
  deadline_id?: string | null;
  concept: string;
  mistake_explanation?: string;
  memory_hook?: string;
  resolved?: boolean;
}

export interface StudyTask {
  id: string;
  deadline_id: string | null;
  course_id: string;
  scheduled_date: string; // YYYY-MM-DD
  stage_name: string;
  task_type: TaskType;
  duration_mins: number;
  priority: number; // 1 (highest) to 5 (lowest)
  status: TaskStatus;
  evening_focus: string | null;
  cold_review_prompt: string | null;
  recommended_gem: GemName;
  level_target: number | null;
  level_units: number;
  is_manual_override: boolean;
  /** Legacy flag from older plans; cleared whenever the session is re-planned. */
  over_capacity?: boolean;
  /** Saved but not on any day: it doesn't fit the daily limits before the date it prepares for. */
  unscheduled?: boolean;
  rolled_over_from: string | null;
  due_date: string | null; // YYYY-MM-DD of linked deadline
  is_finals_recall?: boolean;
}

export interface ScheduleWarning {
  deadline_id: string;
  deadline_title: string;
  code: "TIGHT_SCHEDULE_WARNING" | "LEVEL_CAP_WARNING" | "ROLLOVER_WARNING";
  message: string;
  scheduled_date?: string;
}

export interface ScheduleEngineOptions {
  today?: string;
  timeZone?: string;
  weaknessLogs?: WeaknessLogInput[];
  existingTasks?: StudyTask[];
  deadlines?: DeadlineInput[];
  idFactory?: () => string;
  /** Defaults to the original "standard" behavior when omitted. */
  profile?: StudyProfile;
  /** Sessions being regenerated; a new session for the same stage keeps the old id. */
  replaced?: StudyTask[];
}

export interface ScheduleResult {
  tasks: StudyTask[];
  warnings: ScheduleWarning[];
}

export interface RolloverResult {
  tasks: StudyTask[];
  rolledOverCount: number;
  placedCount: number;
  warnings: ScheduleWarning[];
}

export interface RescheduleResult {
  tasks: StudyTask[];
  preservedCount: number;
  removedCount: number;
  generatedCount: number;
  warnings: ScheduleWarning[];
}

const EVENING_TASK_TYPES: ReadonlySet<TaskType> = new Set([
  "STUDY",
  "PROJECT",
  "HW",
  "FINALS_PREP",
]);

const ASSESSMENT_TYPES: ReadonlySet<DeadlineType> = new Set(["QUIZ", "EXAM", "FINAL"]);

const DRILL_ROTATION = [
  "Non-Repetitive Drills: Speed Sprint & Mixed Problems",
  "Non-Repetitive Drills: Feynman Teach-Back & Edge Cases",
  "Non-Repetitive Drills: Weakness Recovery & Transfer Sets",
  "Non-Repetitive Drills: Timed Mini-Section Synthesis",
] as const;

const PROJECT_MILESTONES = [
  "Scope, Rubric & Architecture Breakdown",
  "Core Draft / Module Implementation",
  "Edge Cases, Debugging & Integration Review",
  "Final Polish, Citations & Submission Check",
] as const;

function defaultIdFactory(prefix = "task"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 11)}`;
}

/**
 * Converts a Date or ISO timestamp into a local calendar date string (YYYY-MM-DD).
 * Pure YYYY-MM-DD strings are returned unchanged.
 */
export function toCalendarDate(input: Date | string, timeZone?: string): string {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }

  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date value: ${String(input)}`);
  }

  if (timeZone) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  }

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseUtcMidnight(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Expected YYYY-MM-DD calendar date, received "${dateStr}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return Date.UTC(year, month - 1, day);
}

/**
 * Adds a signed integer number of calendar days to a YYYY-MM-DD string.
 */
export function addDays(dateStr: string, days: number): string {
  const utc = parseUtcMidnight(dateStr);
  const next = new Date(utc + days * 86_400_000);
  const year = next.getUTCFullYear();
  const month = String(next.getUTCMonth() + 1).padStart(2, "0");
  const day = String(next.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Returns (toDateStr - fromDateStr) in integer calendar days.
 */
export function diffDays(fromDateStr: string, toDateStr: string): number {
  return Math.round((parseUtcMidnight(toDateStr) - parseUtcMidnight(fromDateStr)) / 86_400_000);
}

export function maxDate(a: string, b: string): string {
  return diffDays(a, b) >= 0 ? b : a;
}

export function minDate(a: string, b: string): string {
  return diffDays(a, b) <= 0 ? b : a;
}

export function isEveningTask(
  task: Pick<StudyTask, "task_type" | "status" | "unscheduled">
): boolean {
  return !task.unscheduled && task.status !== "ROLLED_OVER" && EVENING_TASK_TYPES.has(task.task_type);
}

/**
 * Computes how many daily progression mastery levels a task consumes toward the 2-level/day cap.
 */
export function getTaskLevelUnits(task: Pick<StudyTask, "task_type" | "stage_name" | "level_target" | "level_units" | "is_finals_recall">): number {
  if (typeof task.level_units === "number" && Number.isFinite(task.level_units)) {
    return Math.max(0, task.level_units);
  }
  if (task.is_finals_recall) return 0;
  if (task.task_type !== "STUDY" && task.task_type !== "FINALS_PREP") return 0;

  const stage = task.stage_name.toLowerCase();
  if (
    stage.includes("boss recall") ||
    stage.includes("non-repetitive drills") ||
    stage.startsWith("final practice test")
  ) {
    return 0;
  }
  if (stage.includes("levels 1 & 2") || stage.includes("levels 1&2") || stage.includes("levels 3 & 4")) {
    return 2;
  }
  if (stage.includes("level 3") || stage.includes("level 4") || stage.includes("level 5")) {
    return 1;
  }
  if (task.level_target === 2) return 2;
  if (task.level_target && task.level_target >= 3 && task.level_target <= 5) return 1;
  return 0;
}

/**
 * Computes the Smart Start Window date for a deadline based on Section 3.1.
 */
export function computeStartDay(
  type: DeadlineType,
  dueDay: string,
  today: string,
  profile?: StudyProfile
): string {
  if (type === "PROJECT") {
    return today;
  }
  const lookback = (profile?.lookbackDays ?? LOOKBACK_DAYS)[type];
  return maxDate(today, addDays(dueDay, -lookback));
}

function computePriority(type: DeadlineType, daysUntilDue: number, isRecall = false): number {
  if (isRecall) return 3;
  if (type === "FINAL") return daysUntilDue <= 4 ? 1 : 2;
  if (type === "EXAM") return daysUntilDue <= 3 ? 1 : 2;
  if (type === "QUIZ") return daysUntilDue <= 2 ? 1 : 2;
  if (type === "PROJECT") return daysUntilDue <= 2 ? 2 : 3;
  return daysUntilDue <= 1 ? 3 : 4;
}

function buildWeaknessPrompt(
  deadline: DeadlineInput,
  weaknessLogs: WeaknessLogInput[],
  horizonLabel: "14-Day" | "30-Day"
): string {
  const relevant = weaknessLogs.filter(
    (log) =>
      !log.resolved &&
      (log.deadline_id === deadline.id || log.course_id === deadline.course_id)
  );
  const concepts = Array.from(new Set(relevant.map((r) => r.concept))).slice(0, 4);

  if (horizonLabel === "14-Day") {
    if (concepts.length > 0) {
      return `14-Day Boss Recall for ${deadline.title}: Cold recall targeting weak spots (${concepts.join(", ")}). Solve without notes first.`;
    }
    return `14-Day Boss Recall for ${deadline.title}: Mixed active-recall problems from memory to lock in retention.`;
  }

  if (concepts.length > 0) {
    return `30-Day Boss Recall for ${deadline.title}: Long-term cumulative finals synthesis combining ${concepts.join(", ")} with cross-topic problems.`;
  }
  return `30-Day Boss Recall for ${deadline.title}: Long-term retention and cross-topic synthesis for cumulative finals readiness.`;
}

/** How many days of the full ladder the finished (or hand-moved) stages stand for. */
function daysAlreadyCovered(completedStages: Set<string>): number {
  let level = 0;
  let drills = 0;
  for (const name of completedStages) {
    if (name.includes("Boss Recall")) continue;
    if (/\(Day \d+\)/.test(name)) drills += 1;
    else if (name.includes("Level 5")) level = Math.max(level, 5);
    else if (name.includes("Levels 3 & 4") || name === "Level 4") level = Math.max(level, 4);
    else if (name === "Level 3") level = Math.max(level, 3);
    else if (name.includes("Levels 1 & 2")) level = Math.max(level, 2);
  }
  // Levels 1 & 2 share one day; every later level takes one.
  return (level >= 2 ? level - 1 : 0) + drills;
}

function buildAssessmentTasks(
  deadline: DeadlineInput,
  today: string,
  weaknessLogs: WeaknessLogInput[],
  completedStages: Set<string>,
  makeId: () => string,
  profile: StudyProfile
): { tasks: StudyTask[]; warnings: ScheduleWarning[] } {
  const dueDay = toCalendarDate(deadline.due_date);
  const gem: GemName = deadline.recommended_gem ?? "Concept Explorer";
  const taskType: TaskType = deadline.type === "FINAL" ? "FINALS_PREP" : "STUDY";
  const daysUntilDue = diffDays(today, dueDay);
  const warnings: ScheduleWarning[] = [];
  const tasks: StudyTask[] = [];

  if (daysUntilDue < 0) {
    return { tasks, warnings };
  }

  const startDay = computeStartDay(deadline.type, dueDay, today, profile);
  const lastPrepDay = daysUntilDue > 0 ? addDays(dueDay, -1) : today;
  const daysLeft = Math.max(1, diffDays(startDay, lastPrepDay) + 1);
  // Finished work counts as days already spent, so a rebuild continues the ladder
  // from the next level instead of squeezing it into the end of the window.
  const skipped = daysAlreadyCovered(completedStages);
  const windowDays = daysLeft + skipped;

  const stageSpecs: Array<{
    dayOffset: number;
    stage_name: string;
    level_target: number;
    level_units: number;
    duration_mins: number;
    evening_focus: string;
    priorityBoost?: number;
  }> = [];

  if (windowDays === 1) {
    stageSpecs.push({
      dayOffset: 0,
      stage_name: "Concept Overview + Levels 1 & 2 — Final Practice Test & Weakness Review",
      level_target: 2,
      level_units: 2,
      duration_mins: 60,
      evening_focus: "Compressed intro + high-yield weakness review (2-level daily cap enforced)",
      priorityBoost: 1,
    });
    warnings.push({
      deadline_id: deadline.id,
      deadline_title: deadline.title,
      code: "TIGHT_SCHEDULE_WARNING",
      message: `${deadline.title} has only ${daysUntilDue} day(s) before due date; Levels 3–5 were compressed/deferred to respect the strict 2-level/day cap.`,
      scheduled_date: startDay,
    });
  } else if (windowDays === 2) {
    stageSpecs.push(
      {
        dayOffset: 0,
        stage_name: "Concept Overview + Levels 1 & 2",
        level_target: 2,
        level_units: 2,
        duration_mins: 50,
        evening_focus: "Mental model, foundational rules & Level 1–2 checks",
      },
      {
        dayOffset: 1,
        stage_name: "Levels 3 & 4 — Final Practice Test & Weakness Review",
        level_target: 4,
        level_units: 2,
        duration_mins: 60,
        evening_focus: "Applied mechanics, edge cases & timed weakness review",
        priorityBoost: 1,
      }
    );
    warnings.push({
      deadline_id: deadline.id,
      deadline_title: deadline.title,
      code: "TIGHT_SCHEDULE_WARNING",
      message: `${deadline.title} spans 2 prep days; capped at 2 levels/day (Levels 1–4 + Final Review) without cramming Level 5 onto Day 2.`,
      scheduled_date: addDays(startDay, 1),
    });
  } else if (windowDays === 3) {
    stageSpecs.push(
      {
        dayOffset: 0,
        stage_name: "Concept Overview + Levels 1 & 2",
        level_target: 2,
        level_units: 2,
        duration_mins: 50,
        evening_focus: "Mental model, foundational vocabulary & Level 1–2 checks",
      },
      {
        dayOffset: 1,
        stage_name: "Levels 3 & 4",
        level_target: 4,
        level_units: 2,
        duration_mins: 55,
        evening_focus: "Multi-step mechanics, traps & edge cases",
      },
      {
        dayOffset: 2,
        stage_name: "Level 5 & Final Practice Test & Weakness Review",
        level_target: 5,
        level_units: 1,
        duration_mins: 60,
        evening_focus: "Boss synthesis + timed practice test targeting weakness logs",
        priorityBoost: 1,
      }
    );
  } else if (windowDays === 4) {
    stageSpecs.push(
      {
        dayOffset: 0,
        stage_name: "Concept Overview + Levels 1 & 2",
        level_target: 2,
        level_units: 2,
        duration_mins: 45,
        evening_focus: "Mental model, foundational rules & Level 1–2 mastery",
      },
      {
        dayOffset: 1,
        stage_name: "Level 3",
        level_target: 3,
        level_units: 1,
        duration_mins: 45,
        evening_focus: "Core applied mechanics and multi-step problems",
      },
      {
        dayOffset: 2,
        stage_name: "Level 4",
        level_target: 4,
        level_units: 1,
        duration_mins: 45,
        evening_focus: "Edge cases, synthesis traps & transfer problems",
      },
      {
        dayOffset: 3,
        stage_name: "Level 5 & Final Practice Test & Weakness Review",
        level_target: 5,
        level_units: 1,
        duration_mins: 55,
        evening_focus: "Boss synthesis + night-before timed practice test",
        priorityBoost: 1,
      }
    );
  } else {
    // 5+ days: Full chronological ladder + Day 5+ non-repetitive drills + night-before review
    stageSpecs.push(
      {
        dayOffset: 0,
        stage_name: "Concept Overview + Levels 1 & 2",
        level_target: 2,
        level_units: 2,
        duration_mins: 45,
        evening_focus: "Mental model, foundational rules & Level 1–2 mastery",
      },
      {
        dayOffset: 1,
        stage_name: "Level 3",
        level_target: 3,
        level_units: 1,
        duration_mins: 45,
        evening_focus: "Core applied mechanics and multi-step problems",
      },
      {
        dayOffset: 2,
        stage_name: "Level 4",
        level_target: 4,
        level_units: 1,
        duration_mins: 45,
        evening_focus: "Edge cases, synthesis traps & transfer problems",
      },
      {
        dayOffset: 3,
        stage_name: "Level 5",
        level_target: 5,
        level_units: 1,
        duration_mins: 50,
        evening_focus: "Boss-tier mastery and multi-concept synthesis",
      }
    );

    const drillDays = windowDays - 5;
    for (let i = 0; i < drillDays; i += 1) {
      // Long windows get one full timed practice exam, two days before the final review.
      if (profile.timedPracticeExam && drillDays >= 3 && i === drillDays - 2) {
        stageSpecs.push({
          dayOffset: 4 + i,
          stage_name: `Timed Practice Exam (Day ${5 + i}): full past paper, no notes`,
          level_target: 5,
          level_units: 0,
          duration_mins: 60,
          evening_focus:
            "Sit a full past paper or mock exam under real time limits with no notes, then mark it honestly and log every mistake",
        });
        continue;
      }
      const drillName = DRILL_ROTATION[i % DRILL_ROTATION.length];
      stageSpecs.push({
        dayOffset: 4 + i,
        stage_name: `${drillName} (Day ${5 + i})`,
        level_target: 5,
        level_units: 0,
        duration_mins: 45,
        evening_focus: "Fresh non-repeating drills, speed sprints & weakness recovery",
      });
    }

    stageSpecs.push({
      dayOffset: windowDays - 1,
      stage_name: "Final Practice Test & Weakness Review",
      level_target: 5,
      level_units: 0,
      duration_mins: 55,
      evening_focus: "Full-scope timed practice test targeting logged weaknesses; finish early for sleep",
      priorityBoost: 1,
    });
  }

  for (const spec of stageSpecs) {
    if (completedStages.has(spec.stage_name) || spec.dayOffset < skipped) {
      continue;
    }
    const scheduledDate = addDays(startDay, spec.dayOffset - skipped);
    const remaining = diffDays(scheduledDate, dueDay);
    const basePriority = computePriority(deadline.type, remaining);
    const priority = spec.priorityBoost ? Math.min(basePriority, spec.priorityBoost) : basePriority;

    tasks.push({
      id: makeId(),
      deadline_id: deadline.id,
      course_id: deadline.course_id,
      scheduled_date: scheduledDate,
      stage_name: spec.stage_name,
      task_type: taskType,
      duration_mins: scaleMinutes(spec.duration_mins, profile),
      priority,
      status: "PENDING",
      evening_focus: spec.evening_focus,
      cold_review_prompt: null,
      recommended_gem: gem,
      level_target: spec.level_target,
      level_units: spec.level_units,
      is_manual_override: false,
      rolled_over_from: null,
      due_date: dueDay,
      is_finals_recall: false,
    });
  }

  // Cumulative Finals Protection: +14d and +30d Boss Recall tasks
  // Nothing comes after a final, so there is nothing to keep it fresh for.
  if (deadline.type === "FINAL") return { tasks, warnings };
  const recall14Name = `14-Day Boss Recall: ${deadline.title}`;
  const recall30Name = `30-Day Boss Recall: ${deadline.title}`;

  if (!completedStages.has(recall14Name)) {
    const recall14Date = addDays(dueDay, 14);
    if (diffDays(today, recall14Date) >= 0) {
      tasks.push({
        id: makeId(),
        deadline_id: deadline.id,
        course_id: deadline.course_id,
        scheduled_date: recall14Date,
        stage_name: recall14Name,
        task_type: "FINALS_PREP",
        duration_mins: 35,
        priority: 3,
        status: "PENDING",
        evening_focus: "14-day cumulative retention check",
        cold_review_prompt: buildWeaknessPrompt(deadline, weaknessLogs, "14-Day"),
        recommended_gem: gem,
        level_target: 5,
        level_units: 0,
        is_manual_override: false,
        rolled_over_from: null,
        due_date: recall14Date,
        is_finals_recall: true,
      });
    }
  }

  if (!completedStages.has(recall30Name)) {
    const recall30Date = addDays(dueDay, 30);
    if (diffDays(today, recall30Date) >= 0) {
      tasks.push({
        id: makeId(),
        deadline_id: deadline.id,
        course_id: deadline.course_id,
        scheduled_date: recall30Date,
        stage_name: recall30Name,
        task_type: "FINALS_PREP",
        duration_mins: 40,
        priority: 3,
        status: "PENDING",
        evening_focus: "30-day cumulative finals synthesis check",
        cold_review_prompt: buildWeaknessPrompt(deadline, weaknessLogs, "30-Day"),
        recommended_gem: gem,
        level_target: 5,
        level_units: 0,
        is_manual_override: false,
        rolled_over_from: null,
        due_date: recall30Date,
        is_finals_recall: true,
      });
    }
  }

  return { tasks, warnings };
}

function buildProjectOrAssignmentTasks(
  deadline: DeadlineInput,
  today: string,
  completedStages: Set<string>,
  makeId: () => string,
  profile: StudyProfile
): StudyTask[] {
  const dueDay = toCalendarDate(deadline.due_date);
  const daysUntilDue = diffDays(today, dueDay);
  if (daysUntilDue < 0) {
    return [];
  }

  const startDay = computeStartDay(deadline.type, dueDay, today, profile);
  const endDay = daysUntilDue <= 1 ? dueDay : addDays(dueDay, -1);
  const spanDays = Math.max(1, diffDays(startDay, endDay) + 1);

  if (deadline.type === "ASSIGNMENT") {
    const gem: GemName = deadline.recommended_gem ?? "Project & Assignment Architect";
    const stageName = `Assignment Sprint: ${deadline.title}`;
    if (completedStages.has(stageName)) return [];

    return [
      {
        id: makeId(),
        deadline_id: deadline.id,
        course_id: deadline.course_id,
        scheduled_date: startDay,
        stage_name: stageName,
        task_type: "HW",
        duration_mins: scaleMinutes(45, profile),
        priority: computePriority("ASSIGNMENT", daysUntilDue),
        status: "PENDING",
        evening_focus: "Problem set / homework completion",
        cold_review_prompt: null,
        recommended_gem: gem,
        level_target: null,
        level_units: 0,
        is_manual_override: false,
        rolled_over_from: null,
        due_date: dueDay,
        is_finals_recall: false,
      },
    ];
  }

  // PROJECT: immediate start from today distributed cleanly up to endDay
  const gem: GemName = deadline.recommended_gem ?? "Project & Assignment Architect";
  const milestoneCount = Math.min(PROJECT_MILESTONES.length, spanDays);
  const tasks: StudyTask[] = [];

  for (let i = 0; i < milestoneCount; i += 1) {
    const offset =
      milestoneCount === 1
        ? 0
        : Math.round((i * (spanDays - 1)) / (milestoneCount - 1));
    const scheduledDate = addDays(startDay, offset);
    const stageName = `${deadline.title}: ${PROJECT_MILESTONES[i]}`;
    if (completedStages.has(stageName)) continue;

    tasks.push({
      id: makeId(),
      deadline_id: deadline.id,
      course_id: deadline.course_id,
      scheduled_date: scheduledDate,
      stage_name: stageName,
      task_type: "PROJECT",
      duration_mins: scaleMinutes(50, profile),
      priority: computePriority("PROJECT", diffDays(scheduledDate, dueDay)),
      status: "PENDING",
      evening_focus: PROJECT_MILESTONES[i],
      cold_review_prompt: null,
      recommended_gem: gem,
      level_target: i + 1,
      level_units: 0,
      is_manual_override: false,
      rolled_over_from: null,
      due_date: dueDay,
      is_finals_recall: false,
    });
  }

  return tasks;
}

export const WEEKLY_REVIEW_PREFIX = "Weekly Review";
const WEEKLY_REVIEW_WEEKS = 4;

function weekdayOf(dateStr: string): number {
  return new Date(parseUtcMidnight(dateStr)).getUTCDay();
}

/** A stable weekday (0-6) for each class, so its review lands on the same day every week. */
function weekdayForCourse(courseId: string): number {
  let sum = 0;
  for (let i = 0; i < courseId.length; i += 1) {
    sum = (sum + courseId.charCodeAt(i)) % 7;
  }
  return sum;
}

/**
 * One recurring review per class for the next few weeks: redo the week's problems, rewrite notes
 * from memory, and list what is still unclear. This keeps you current between deadlines.
 */
function buildWeeklyReviewTasks(
  deadlines: DeadlineInput[],
  preserved: StudyTask[],
  existingAll: StudyTask[],
  today: string,
  profile: StudyProfile,
  makeId: () => string
): StudyTask[] {
  if (profile.weeklyReviewMinutes <= 0) return [];

  const byCourse = new Map<string, DeadlineInput[]>();
  for (const deadline of deadlines) {
    if (diffDays(today, toCalendarDate(deadline.due_date)) < 0) continue;
    const bucket = byCourse.get(deadline.course_id) ?? [];
    bucket.push(deadline);
    byCourse.set(deadline.course_id, bucket);
  }

  const tasks: StudyTask[] = [];
  for (const [courseId, courseDeadlines] of Array.from(byCourse.entries())) {
    const dueDates = courseDeadlines.map((d) => toCalendarDate(d.due_date)).sort();
    const lastDue = dueDates[dueDates.length - 1];
    const gem: GemName =
      courseDeadlines.find((d) => d.recommended_gem)?.recommended_gem ?? "Concept Explorer";

    // Weekly "slots": the same weekday every week. A slot belongs to the week that starts on
    // its nominal date, so a review pushed a few days later by a busy night still counts for it.
    const targetWeekday = weekdayForCourse(courseId);
    let slotStart = addDays(today, -6); // this week's slot stays open until it is done
    while (weekdayOf(slotStart) !== targetWeekday) {
      slotStart = addDays(slotStart, 1);
    }

    for (let week = 0; week < WEEKLY_REVIEW_WEEKS + 1; week += 1) {
      const nominal = addDays(slotStart, week * 7);
      const scheduled = maxDate(nominal, today);
      if (diffDays(scheduled, lastDue) <= 0) break; // never on or after the class's last deadline

      // A slot that has already started is only rebuilt if a review was planned for it and never
      // finished (so a rebuild can't silently drop it). Brand-new plans don't back-fill the past.
      if (diffDays(today, nominal) < 0) {
        const carriedOver = existingAll.some((t) => {
          if (t.course_id !== courseId || !t.stage_name.startsWith(WEEKLY_REVIEW_PREFIX)) return false;
          if (t.status !== "PENDING" || t.is_manual_override) return false;
          const offset = diffDays(nominal, t.scheduled_date);
          return offset >= 0 && offset <= 6;
        });
        if (!carriedOver) continue;
      }

      const alreadyDone = preserved.some((t) => {
        if (t.course_id !== courseId || !t.stage_name.startsWith(WEEKLY_REVIEW_PREFIX)) return false;
        if (t.status !== "COMPLETED" && !t.is_manual_override) return false;
        const offset = diffDays(nominal, t.scheduled_date);
        return offset >= 0 && offset <= 6;
      });
      if (alreadyDone) continue;

      tasks.push({
        id: makeId(),
        deadline_id: null,
        course_id: courseId,
        scheduled_date: scheduled,
        stage_name: `${WEEKLY_REVIEW_PREFIX}: consolidate this week's material`,
        task_type: "STUDY",
        duration_mins: profile.weeklyReviewMinutes,
        priority: 3,
        status: "PENDING",
        evening_focus:
          "Redo this week's problems without notes, rewrite your lecture notes from memory, and list what is still unclear",
        cold_review_prompt: null,
        recommended_gem: gem,
        level_target: null,
        level_units: 0,
        is_manual_override: false,
        rolled_over_from: null,
        due_date: null,
        is_finals_recall: false,
      });
      if (tasks.filter((t) => t.course_id === courseId).length >= WEEKLY_REVIEW_WEEKS) break;
    }
  }
  return tasks;
}

/**
 * Generates raw backward-scheduled tasks for a single deadline before cross-deadline daily cap balancing.
 */
export function generateDeadlineTasks(
  deadline: DeadlineInput,
  options: ScheduleEngineOptions = {}
): { tasks: StudyTask[]; warnings: ScheduleWarning[] } {
  const today = options.today
    ? toCalendarDate(options.today, options.timeZone)
    : toCalendarDate(new Date(), options.timeZone);
  const makeId = options.idFactory ?? (() => defaultIdFactory("task"));
  const weaknessLogs = options.weaknessLogs ?? [];
  const profile = options.profile ?? STUDY_PROFILES.standard;

  const completedStages = new Set(
    (options.existingTasks ?? [])
      .filter(
        (t) =>
          t.deadline_id === deadline.id &&
          (t.status === "COMPLETED" || t.is_manual_override)
      )
      .map((t) => t.stage_name)
  );

  if (ASSESSMENT_TYPES.has(deadline.type)) {
    return buildAssessmentTasks(deadline, today, weaknessLogs, completedStages, makeId, profile);
  }

  return {
    tasks: buildProjectOrAssignmentTasks(deadline, today, completedStages, makeId, profile),
    warnings: [],
  };
}

function compareTaskPriority(a: StudyTask, b: StudyTask): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  const dueA = a.due_date ?? "9999-12-31";
  const dueB = b.due_date ?? "9999-12-31";
  if (dueA !== dueB) return dueA.localeCompare(dueB);
  const lvlA = a.level_target ?? 99;
  const lvlB = b.level_target ?? 99;
  if (lvlA !== lvlB) return lvlA - lvlB;
  return a.scheduled_date.localeCompare(b.scheduled_date);
}

interface DayLoad {
  taskCount: number;
  levelUnits: number;
  rolloverCount: number;
  minutes: number;
}

/** Where a stage sits in its deadline's ladder. Lower ranks must be studied first. */
function stageRank(task: StudyTask): number {
  const drillDay = /\(Day (\d+)\)/.exec(task.stage_name);
  if (drillDay) return 100 + Number(drillDay[1]);
  if (task.stage_name.startsWith("Final Practice Test")) return 1000;
  return task.level_target ?? 0;
}

/**
 * The one allocator behind add, move, rollover and rebuild. It never removes a session:
 * every task passed in comes back, and one that fits no day is marked `unscheduled`.
 *
 * Completed, hand-moved, cold-review and missed sessions stay where they are. Everything else
 * is placed nearest due date first: each deadline first gets one session, then the rest of its
 * ladder in level order, never after the date it prepares for.
 */
export function rebalanceSchedule(
  inputTasks: StudyTask[],
  options: Pick<ScheduleEngineOptions, "today" | "timeZone" | "deadlines" | "profile"> = {}
): ScheduleResult {
  const today = options.today
    ? toCalendarDate(options.today, options.timeZone)
    : toCalendarDate(new Date(), options.timeZone);
  const deadlineMap = new Map((options.deadlines ?? []).map((d) => [d.id, d]));
  const profile = options.profile ?? STUDY_PROFILES.standard;

  const dueOf = (task: StudyTask): string | null => {
    const deadline = task.deadline_id ? deadlineMap.get(task.deadline_id) : undefined;
    return deadline?.due_date ? toCalendarDate(deadline.due_date) : task.due_date;
  };
  const isAssessment = (task: StudyTask): boolean => {
    const deadline = task.deadline_id ? deadlineMap.get(task.deadline_id) : undefined;
    if (deadline) return ASSESSMENT_TYPES.has(deadline.type);
    return task.task_type === "STUDY" || task.task_type === "FINALS_PREP";
  };
  /** Last day a session may sit on. null means no limit. */
  const latestDay = (task: StudyTask): string | null => {
    if (task.is_finals_recall) return null;
    // A weekly review belongs to its own week and does not slide into later ones.
    if (!task.deadline_id) return addDays(task.scheduled_date, 6);
    const due = dueOf(task);
    if (!due) return null;
    if (isAssessment(task)) return diffDays(today, due) > 0 ? addDays(due, -1) : due;
    // An overdue project or assignment is still worth finishing.
    return diffDays(today, due) >= 0 ? due : null;
  };
  const examPassed = (task: StudyTask): boolean => {
    const due = dueOf(task);
    return Boolean(
      due && task.deadline_id && !task.is_finals_recall && isAssessment(task) && diffDays(today, due) < 0
    );
  };

  const fixed: StudyTask[] = [];
  const movable: StudyTask[] = [];
  for (const task of inputTasks) {
    const due = dueOf(task);
    // A hand-moved session left behind its exam (the exam moved earlier) has to be re-placed.
    const strandedManual =
      task.is_manual_override &&
      !task.is_finals_recall &&
      task.deadline_id !== null &&
      due !== null &&
      diffDays(today, due) >= 0 &&
      diffDays(due, task.scheduled_date) > 0;
    const missed = !task.unscheduled && diffDays(task.scheduled_date, today) > 0;
    const stays =
      task.task_type === "COLD_REVIEW" ||
      task.status !== "PENDING" ||
      missed ||
      (task.is_manual_override && !strandedManual);
    (stays ? fixed : movable).push(task);
  }

  const loads = new Map<string, DayLoad>();
  const getLoad = (date: string): DayLoad => {
    let load = loads.get(date);
    if (!load) {
      load = { taskCount: 0, levelUnits: 0, rolloverCount: 0, minutes: 0 };
      loads.set(date, load);
    }
    return load;
  };
  const addLoad = (date: string, task: StudyTask, sign: 1 | -1 = 1) => {
    const load = getLoad(date);
    load.taskCount += sign;
    load.minutes += sign * task.duration_mins;
    load.levelUnits += sign * getTaskLevelUnits(task);
    if (task.rolled_over_from) load.rolloverCount += sign;
  };
  const canPlace = (date: string, task: StudyTask): boolean => {
    const load = getLoad(date);
    if (load.taskCount + 1 > profile.maxTasksPerDay) return false;
    if (load.minutes + task.duration_mins > profile.maxMinutesPerDay) return false;
    const units = getTaskLevelUnits(task);
    if (units > 0 && load.levelUnits + units > profile.maxLevelsPerDay) return false;
    if (task.rolled_over_from && load.rolloverCount + 1 > profile.maxRolloverPerDay) return false;
    return true;
  };
  for (const task of fixed) {
    if (isEveningTask(task)) addLoad(task.scheduled_date, task);
  }

  const groupKey = (task: StudyTask): string =>
    task.deadline_id ? `${task.deadline_id}:${task.is_finals_recall ? "recall" : "prep"}` : `solo:${task.id}`;

  interface Group {
    key: string;
    tier: number; // 0 deadline prep, 1 weekly review, 2 later recall
    due: string;
    priority: number;
    stages: StudyTask[];
  }
  const groups = new Map<string, Group>();
  for (const task of movable) {
    const key = groupKey(task);
    const group = groups.get(key) ?? {
      key,
      tier: task.is_finals_recall ? 2 : task.deadline_id ? 0 : 1,
      due: dueOf(task) ?? "9999-12-31",
      priority: task.priority,
      stages: [],
    };
    group.priority = Math.min(group.priority, task.priority);
    group.stages.push(task);
    groups.set(key, group);
  }
  const ordered = Array.from(groups.values()).sort(
    (a, b) =>
      a.tier - b.tier || a.due.localeCompare(b.due) || a.priority - b.priority || a.key.localeCompare(b.key)
  );
  for (const group of ordered) {
    group.stages.sort(
      (a, b) => stageRank(a) - stageRank(b) || a.scheduled_date.localeCompare(b.scheduled_date)
    );
  }

  /** The wanted day or the next free one, else the closest free day before it. */
  const findDay = (task: StudyTask, wanted: string, floor: string, ceiling: string | null): string | null => {
    if (examPassed(task)) return null;
    const limit = latestDay(task);
    const last = limit && ceiling ? minDate(limit, ceiling) : (limit ?? ceiling);
    if (last && diffDays(floor, last) < 0) return null;
    let start = maxDate(wanted, floor);
    if (last) start = minDate(start, last);
    const forward = last ? diffDays(start, last) : 90;
    for (let offset = 0; offset <= forward; offset += 1) {
      const day = addDays(start, offset);
      if (canPlace(day, task)) return day;
    }
    for (let day = addDays(start, -1); diffDays(floor, day) >= 0; day = addDays(day, -1)) {
      if (canPlace(day, task)) return day;
    }
    return null;
  };

  /** Places a ladder in level order and stops at the first stage with no room. */
  const placeGroup = (group: Group, early: boolean): Map<string, string> => {
    const days = new Map<string, string>();
    const sameLadder = fixed.filter((t) => groupKey(t) === group.key && isEveningTask(t));
    let previous = today;
    for (const task of group.stages) {
      const rank = stageRank(task);
      let floor = previous;
      let ceiling: string | null = null;
      for (const other of sameLadder) {
        if (stageRank(other) < rank) floor = maxDate(floor, other.scheduled_date);
        else if (
          stageRank(other) > rank &&
          other.status === "PENDING" &&
          diffDays(today, other.scheduled_date) >= 0
        ) {
          ceiling = ceiling ? minDate(ceiling, other.scheduled_date) : other.scheduled_date;
        }
      }
      // A weekly review is never pulled into an earlier week, where a rebuild would lose track of it.
      if (!task.deadline_id) floor = maxDate(floor, task.scheduled_date);
      const day = findDay(task, early ? floor : task.scheduled_date, floor, ceiling);
      if (!day) break;
      days.set(task.id, day);
      addLoad(day, task);
      previous = day;
    }
    return days;
  };
  const unplace = (group: Group, days: Map<string, string>) => {
    for (const task of group.stages) {
      const day = days.get(task.id);
      if (day) addLoad(day, task, -1);
    }
  };

  // First pass: hold one session for every deadline, so a long ladder can't crowd another out.
  const held = new Map<string, { day: string; task: StudyTask }>();
  for (const group of ordered) {
    if (group.tier !== 0) continue;
    const alreadyHasOne = fixed.some(
      (t) => groupKey(t) === group.key && isEveningTask(t) && diffDays(today, t.scheduled_date) >= 0
    );
    if (alreadyHasOne) continue;
    const task = group.stages[0];
    const day = findDay(task, task.scheduled_date, today, null);
    if (day) {
      held.set(group.key, { day, task });
      addLoad(day, task);
    }
  }

  // Second pass: place each ladder, packing it earlier when the planned days can't hold it.
  const placedDays = new Map<string, string>();
  for (const group of ordered) {
    const hold = held.get(group.key);
    if (hold) addLoad(hold.day, hold.task, -1);
    let days = placeGroup(group, false);
    if (days.size < group.stages.length) {
      unplace(group, days);
      const early = placeGroup(group, true);
      if (early.size > days.size) {
        days = early;
      } else {
        unplace(group, early);
        days = placeGroup(group, false);
      }
    }
    days.forEach((day, id) => placedDays.set(id, day));
  }

  const moved = movable.map((task): StudyTask => {
    const day = placedDays.get(task.id);
    const next: StudyTask = {
      ...task,
      level_units: getTaskLevelUnits(task),
      scheduled_date: day ?? task.scheduled_date,
    };
    if (task.over_capacity) next.over_capacity = false;
    if (!day) next.unscheduled = true;
    else if (task.unscheduled) next.unscheduled = false;
    const unchanged =
      next.scheduled_date === task.scheduled_date &&
      next.unscheduled === task.unscheduled &&
      next.over_capacity === task.over_capacity &&
      next.level_units === task.level_units;
    return unchanged ? task : next;
  });

  const tasks = [...fixed, ...moved].sort(
    (a, b) => a.scheduled_date.localeCompare(b.scheduled_date) || compareTaskPriority(a, b)
  );

  const warnings: ScheduleWarning[] = [];
  for (const group of ordered) {
    const left = group.stages.filter(
      (t) =>
        !placedDays.has(t.id) &&
        !examPassed(t) &&
        (t.deadline_id !== null || diffDays(today, addDays(t.scheduled_date, 6)) >= 0)
    );
    if (left.length === 0) continue;
    const first = left[0];
    const deadline = first.deadline_id ? deadlineMap.get(first.deadline_id) : undefined;
    const title = deadline?.title ?? first.stage_name;
    const nothing =
      group.tier === 0 &&
      !tasks.some(
        (t) => groupKey(t) === group.key && isEveningTask(t) && diffDays(today, t.scheduled_date) >= 0
      );
    warnings.push({
      deadline_id: first.deadline_id ?? first.id,
      deadline_title: title,
      code: "TIGHT_SCHEDULE_WARNING",
      message:
        `Not planned: ${left.length} session(s) for ${title} don't fit your daily limit ` +
        `(${profile.maxTasksPerDay} sessions, ${profile.maxMinutesPerDay} minutes, ${profile.maxLevelsPerDay} levels). ` +
        `They are saved under "Doesn't fit".${nothing ? " It has no study time yet." : ""}`,
      scheduled_date: first.scheduled_date,
    });
  }

  return { tasks, warnings };
}

/** Gives regenerated sessions the ids of the ones they replace, so history stays attached. */
function reuseIds(generated: StudyTask[], replaced: StudyTask[]): StudyTask[] {
  const unused = [...replaced];
  const matches = new Map<string, StudyTask>();
  // Drill names carry a day number that shifts between rebuilds, so a second pass ignores it.
  const kind = (name: string) => (/\(Day \d+\)/.test(name) ? "drill" : name);
  for (const same of [(name: string) => name, kind]) {
    for (const task of generated) {
      if (matches.has(task.id)) continue;
      const index = unused.findIndex(
        (old) =>
          old.deadline_id === task.deadline_id &&
          old.course_id === task.course_id &&
          same(old.stage_name) === same(task.stage_name) &&
          (task.deadline_id !== null ||
            Math.abs(diffDays(old.scheduled_date, task.scheduled_date)) <= 6)
      );
      if (index >= 0) matches.set(task.id, unused.splice(index, 1)[0]);
    }
  }
  return generated.map((task) => {
    const old = matches.get(task.id);
    return old ? { ...old, ...task, id: old.id } : task;
  });
}

/**
 * Generates and balances a full schedule across all provided deadlines while preserving
 * existing completed, rolled-over, or manually overridden tasks.
 */
export function buildScheduleForDeadlines(
  deadlines: DeadlineInput[],
  options: ScheduleEngineOptions = {}
): ScheduleResult {
  const today = options.today
    ? toCalendarDate(options.today, options.timeZone)
    : toCalendarDate(new Date(), options.timeZone);
  const existing = options.existingTasks ?? [];

  // Only upcoming deadlines (and weekly reviews) are regenerated. Anything else is carried over.
  const upcomingIds = new Set(
    deadlines.filter((d) => diffDays(today, toCalendarDate(d.due_date)) >= 0).map((d) => d.id)
  );
  const preservedTasks = existing.filter(
    (t) =>
      (t.deadline_id !== null && !upcomingIds.has(t.deadline_id)) ||
      t.status === "COMPLETED" ||
      t.status === "ROLLED_OVER" ||
      t.is_manual_override ||
      t.task_type === "COLD_REVIEW"
  );

  const generatedTasks: StudyTask[] = [];
  const warnings: ScheduleWarning[] = [];

  const sortedDeadlines = [...deadlines].sort((a, b) =>
    toCalendarDate(a.due_date).localeCompare(toCalendarDate(b.due_date))
  );

  for (const deadline of sortedDeadlines) {
    const result = generateDeadlineTasks(deadline, {
      ...options,
      today,
      existingTasks: preservedTasks,
    });
    generatedTasks.push(...result.tasks);
    warnings.push(...result.warnings);
  }

  // Recurring weekly reviews (only for profiles that ask for them)
  generatedTasks.push(
    ...buildWeeklyReviewTasks(
      sortedDeadlines,
      preservedTasks,
      existing,
      today,
      options.profile ?? STUDY_PROFILES.standard,
      options.idFactory ?? (() => defaultIdFactory("task"))
    )
  );

  const preservedIds = new Set(preservedTasks.map((t) => t.id));
  const replaced = existing.filter((t) => !preservedIds.has(t.id));

  const balanced = rebalanceSchedule([...preservedTasks, ...reuseIds(generatedTasks, replaced)], {
    today,
    timeZone: options.timeZone,
    deadlines,
    profile: options.profile,
  });

  return {
    tasks: balanced.tasks,
    warnings: [...warnings, ...balanced.warnings],
  };
}

/**
 * Plans one new (or newly moved) deadline together with the sessions that already exist.
 * Unfinished sessions may move to make room for a nearer deadline; none are removed.
 */
export function addToSchedule(
  deadline: DeadlineInput,
  courseDeadlines: DeadlineInput[],
  existing: StudyTask[],
  options: ScheduleEngineOptions = {}
): ScheduleResult {
  const today = options.today
    ? toCalendarDate(options.today, options.timeZone)
    : toCalendarDate(new Date(), options.timeZone);
  const profile = options.profile ?? STUDY_PROFILES.standard;
  const fresh = generateDeadlineTasks(deadline, { ...options, today, existingTasks: existing });
  const weekly = buildWeeklyReviewTasks(
    courseDeadlines.filter((d) => d.course_id === deadline.course_id),
    // Every weekly review already saved counts, so none is planned twice.
    existing.map((t) => ({ ...t, is_manual_override: true })),
    existing,
    today,
    profile,
    options.idFactory ?? (() => defaultIdFactory("task"))
  );
  const added = reuseIds([...fresh.tasks, ...weekly], options.replaced ?? []);
  const balanced = rebalanceSchedule([...existing, ...added], {
    today,
    timeZone: options.timeZone,
    deadlines: courseDeadlines,
    profile,
  });
  return {
    tasks: balanced.tasks,
    warnings: [...fresh.warnings, ...balanced.warnings],
  };
}

/**
 * Runs the Missed Day / Rollover pass for incomplete PENDING tasks scheduled prior to `today`.
 * Marks missed tasks as `ROLLED_OVER` (preserving history) and materializes new `PENDING` tasks
 * starting on `today` with `rolled_over_from`, strictly enforcing:
 * - MAX_ROLLOVER_PER_DAY = 2
 * - MAX_TASKS_PER_DAY = 3
 * - MAX_LEVELS_PER_DAY = 2
 */
export function rolloverMissedTasks(
  tasks: StudyTask[],
  options: ScheduleEngineOptions = {}
): RolloverResult {
  const today = options.today
    ? toCalendarDate(options.today, options.timeZone)
    : toCalendarDate(new Date(), options.timeZone);
  const makeId = options.idFactory ?? (() => defaultIdFactory("rollover"));
  const deadlineMap = new Map((options.deadlines ?? []).map((d) => [d.id, d]));

  const missed: StudyTask[] = [];
  const unaffected: StudyTask[] = [];

  for (const task of tasks) {
    if (
      task.status === "PENDING" &&
      isEveningTask(task) &&
      diffDays(task.scheduled_date, today) > 0
    ) {
      missed.push(task);
    } else {
      unaffected.push({ ...task, level_units: getTaskLevelUnits(task) });
    }
  }

  if (missed.length === 0) {
    return {
      tasks: unaffected,
      rolledOverCount: 0,
      placedCount: 0,
      warnings: [],
    };
  }

  const historicalRolled: StudyTask[] = missed.map((t) => ({
    ...t,
    status: "ROLLED_OVER",
    level_units: getTaskLevelUnits(t),
  }));

  const examPassed = (t: StudyTask) => {
    const dl = t.deadline_id ? deadlineMap.get(t.deadline_id) : undefined;
    return Boolean(dl && ASSESSMENT_TYPES.has(dl.type) && diffDays(today, toCalendarDate(dl.due_date)) <= 0);
  };

  const rematerialized: StudyTask[] = missed
    .filter((t) => !examPassed(t))
    .sort(compareTaskPriority)
    .map((t) => ({
      ...t,
      id: makeId(),
      scheduled_date: today,
      status: "PENDING",
      is_manual_override: false,
      rolled_over_from: t.scheduled_date,
      unscheduled: false,
      level_units: getTaskLevelUnits(t),
    }));

  const balanced = rebalanceSchedule([...unaffected, ...rematerialized], {
    today,
    timeZone: options.timeZone,
    deadlines: options.deadlines,
    profile: options.profile,
  });

  const newIds = new Set(rematerialized.map((t) => t.id));
  const placedCount = balanced.tasks.filter((t) => newIds.has(t.id) && !t.unscheduled).length;

  return {
    tasks: [...historicalRolled, ...balanced.tasks].sort((a, b) =>
      a.scheduled_date.localeCompare(b.scheduled_date)
    ),
    rolledOverCount: historicalRolled.length,
    placedCount,
    warnings: balanced.warnings,
  };
}

/**
 * Rebuilds unpushed mutable PENDING tasks when a deadline's due_date, type, or title changes,
 * preserving COMPLETED, ROLLED_OVER, and manually overridden tasks, and updating 14d/30d Boss Recall tasks.
 */
export function rescheduleDeadline(
  previousDeadline: DeadlineInput,
  updatedDeadline: DeadlineInput,
  allTasks: StudyTask[],
  options: ScheduleEngineOptions = {}
): RescheduleResult {
  const today = options.today
    ? toCalendarDate(options.today, options.timeZone)
    : toCalendarDate(new Date(), options.timeZone);

  const changed =
    toCalendarDate(previousDeadline.due_date) !== toCalendarDate(updatedDeadline.due_date) ||
    previousDeadline.type !== updatedDeadline.type ||
    previousDeadline.title !== updatedDeadline.title ||
    previousDeadline.recommended_gem !== updatedDeadline.recommended_gem;

  if (!changed) {
    return {
      tasks: allTasks,
      preservedCount: allTasks.length,
      removedCount: 0,
      generatedCount: 0,
      warnings: [],
    };
  }

  const keptTasks: StudyTask[] = [];
  const replaced: StudyTask[] = [];
  // Nothing can be regenerated for a date already past, so keep what is there.
  const movedToPast = diffDays(today, toCalendarDate(updatedDeadline.due_date)) < 0;

  for (const task of allTasks) {
    const belongsToDeadline = task.deadline_id === updatedDeadline.id;
    const isMutablePending =
      belongsToDeadline && task.status === "PENDING" && !task.is_manual_override;

    if (isMutablePending && !movedToPast) {
      replaced.push(task);
    } else {
      keptTasks.push(task);
    }
  }

  const mergedDeadlines = options.deadlines
    ? options.deadlines.map((d) => (d.id === updatedDeadline.id ? updatedDeadline : d))
    : [updatedDeadline];
  const planned = addToSchedule(updatedDeadline, mergedDeadlines, keptTasks, {
    ...options,
    today,
    replaced,
  });
  const plannedIds = new Set(planned.tasks.map((t) => t.id));

  return {
    tasks: planned.tasks,
    preservedCount: keptTasks.length,
    removedCount: replaced.filter((t) => !plannedIds.has(t.id)).length,
    generatedCount: planned.tasks.length - keptTasks.length,
    warnings: planned.warnings,
  };
}
