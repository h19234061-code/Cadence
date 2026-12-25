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
  /** Planned anyway because no day had room under the daily limits. */
  over_capacity?: boolean;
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

export function isEveningTask(task: Pick<StudyTask, "task_type" | "status">): boolean {
  return task.status !== "ROLLED_OVER" && EVENING_TASK_TYPES.has(task.task_type);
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

/**
 * Enforces daily cognitive load invariants across all evening tasks:
 * - MAX_TASKS_PER_DAY = 3 evening tasks per date
 * - MAX_LEVELS_PER_DAY = 2 mastery progression levels per date
 * - MAX_ROLLOVER_PER_DAY = 2 rolled-over tasks per date
 * Preserves chronological stage order per deadline and shifts lower-priority overflow forward.
 */
export function rebalanceSchedule(
  inputTasks: StudyTask[],
  options: Pick<ScheduleEngineOptions, "today" | "timeZone" | "deadlines" | "profile"> = {}
): ScheduleResult {
  const today = options.today
    ? toCalendarDate(options.today, options.timeZone)
    : toCalendarDate(new Date(), options.timeZone);
  const deadlineMap = new Map((options.deadlines ?? []).map((d) => [d.id, d]));
  const warnings: ScheduleWarning[] = [];
  const maxTasks = options.profile?.maxTasksPerDay ?? MAX_TASKS_PER_DAY;
  const maxLevels = options.profile?.maxLevelsPerDay ?? MAX_LEVELS_PER_DAY;
  const maxRollover = options.profile?.maxRolloverPerDay ?? MAX_ROLLOVER_PER_DAY;
  const maxMinutes = options.profile?.maxMinutesPerDay ?? STUDY_PROFILES.standard.maxMinutesPerDay;

  const nonEveningOrHistorical: StudyTask[] = [];
  const pinnedEvening: StudyTask[] = [];
  const mutableEvening: StudyTask[] = [];

  for (const task of inputTasks) {
    const normalized: StudyTask = {
      ...task,
      level_units: getTaskLevelUnits(task),
    };
    // Decided again below for every task that can still move.
    if (normalized.over_capacity && normalized.status === "PENDING" && !normalized.is_manual_override) {
      normalized.over_capacity = false;
    }
    if (!isEveningTask(normalized)) {
      nonEveningOrHistorical.push(normalized);
    } else if (normalized.status === "COMPLETED" || normalized.is_manual_override) {
      pinnedEvening.push(normalized);
    } else {
      mutableEvening.push(normalized);
    }
  }

  interface DayLoad {
    taskCount: number;
    levelUnits: number;
    rolloverCount: number;
    minutes: number;
  }

  const dayLoads = new Map<string, DayLoad>();
  const getLoad = (date: string): DayLoad => {
    let load = dayLoads.get(date);
    if (!load) {
      load = { taskCount: 0, levelUnits: 0, rolloverCount: 0, minutes: 0 };
      dayLoads.set(date, load);
    }
    return load;
  };

  const addLoad = (date: string, task: StudyTask) => {
    const load = getLoad(date);
    load.taskCount += 1;
    load.minutes += task.duration_mins;
    load.levelUnits += getTaskLevelUnits(task);
    if (task.rolled_over_from) {
      load.rolloverCount += 1;
    }
  };

  for (const pinned of pinnedEvening) {
    addLoad(pinned.scheduled_date, pinned);
  }

  const canPlace = (date: string, task: StudyTask): boolean => {
    const load = getLoad(date);
    if (load.taskCount + 1 > maxTasks) return false;
    if (load.minutes + task.duration_mins > maxMinutes) return false;
    const units = getTaskLevelUnits(task);
    if (units > 0 && load.levelUnits + units > maxLevels) return false;
    if (task.rolled_over_from && load.rolloverCount + 1 > maxRollover) return false;
    return true;
  };

  // Track earliest allowed date per deadline so shifted stages never invert chronological order
  const minDateByDeadline = new Map<string, string>();
  for (const pinned of pinnedEvening) {
    if (pinned.deadline_id && !pinned.is_finals_recall) {
      const prev = minDateByDeadline.get(pinned.deadline_id);
      if (!prev || diffDays(prev, pinned.scheduled_date) > 0) {
        minDateByDeadline.set(pinned.deadline_id, pinned.scheduled_date);
      }
    }
  }

  // Group tasks so each deadline's chronological stages stay together while
  // higher-priority deadlines always claim slots before lower-priority tasks/overflow.
  const groupKeyMap = new Map<string, { minPriority: number; dueDate: string }>();
  const getGroupId = (task: StudyTask): string =>
    task.deadline_id ? `${task.deadline_id}:${task.is_finals_recall ? "recall" : "prep"}` : `solo:${task.id}`;

  for (const task of mutableEvening) {
    const gid = getGroupId(task);
    const due = task.due_date ?? "9999-12-31";
    const existing = groupKeyMap.get(gid);
    if (!existing) {
      groupKeyMap.set(gid, { minPriority: task.priority, dueDate: due });
    } else {
      existing.minPriority = Math.min(existing.minPriority, task.priority);
      if (due < existing.dueDate) existing.dueDate = due;
    }
  }

  const ordered = [...mutableEvening].sort((a, b) => {
    const gidA = getGroupId(a);
    const gidB = getGroupId(b);
    if (gidA !== gidB) {
      const keyA = groupKeyMap.get(gidA)!;
      const keyB = groupKeyMap.get(gidB)!;
      if (keyA.minPriority !== keyB.minPriority) return keyA.minPriority - keyB.minPriority;
      if (keyA.dueDate !== keyB.dueDate) return keyA.dueDate.localeCompare(keyB.dueDate);
      return gidA.localeCompare(gidB);
    }
    const dateCmp = a.scheduled_date.localeCompare(b.scheduled_date);
    if (dateCmp !== 0) return dateCmp;
    return (a.level_target ?? 99) - (b.level_target ?? 99);
  });

  const placed: StudyTask[] = [];

  for (const task of ordered) {
    const deadline = task.deadline_id ? deadlineMap.get(task.deadline_id) : undefined;
    const dueDay = task.due_date ?? (deadline ? toCalendarDate(deadline.due_date) : null);
    const isPreExamBounded =
      Boolean(dueDay) &&
      !task.is_finals_recall &&
      (deadline ? ASSESSMENT_TYPES.has(deadline.type) : task.task_type === "STUDY");

    // Nothing can prepare for an exam that has already happened.
    if (isPreExamBounded && dueDay && diffDays(today, dueDay) < 0) continue;
    const maxAllowedDate =
      isPreExamBounded && dueDay
        ? diffDays(today, dueDay) > 0 ? addDays(dueDay, -1) : dueDay
        : null;

    let candidateDate = maxDate(task.scheduled_date, today);
    if (task.deadline_id && !task.is_finals_recall) {
      const floorDate = minDateByDeadline.get(task.deadline_id);
      if (floorDate) {
        candidateDate = maxDate(candidateDate, floorDate);
      }
    }

    let placedTask: StudyTask | null = null;
    const maxLookahead = maxAllowedDate
      ? Math.max(0, diffDays(candidateDate, maxAllowedDate))
      : 90;

    for (let offset = 0; offset <= maxLookahead; offset += 1) {
      const tryDate = addDays(candidateDate, offset);
      if (canPlace(tryDate, task)) {
        placedTask = { ...task, scheduled_date: tryDate };
        addLoad(tryDate, placedTask);
        break;
      }
    }

    // If forward days up to dueDay - 1 are full for a pre-exam task, search backward down to today
    if (!placedTask && maxAllowedDate) {
      const searchStart = minDate(candidateDate, maxAllowedDate);
      const backDays = Math.max(0, diffDays(today, searchStart));
      for (let back = 1; back <= backDays; back += 1) {
        const tryDate = addDays(searchStart, -back);
        const floorDate = task.deadline_id ? minDateByDeadline.get(task.deadline_id) : undefined;
        if (floorDate && diffDays(floorDate, tryDate) < 0) {
          break;
        }
        if (canPlace(tryDate, task)) {
          placedTask = { ...task, scheduled_date: tryDate };
          addLoad(tryDate, placedTask);
          break;
        }
      }
    }

    // No day has room: leave it out and say so, so no night exceeds the limits.
    if (!placedTask) {
      const title = deadline?.title ?? task.stage_name;
      warnings.push({
        deadline_id: task.deadline_id ?? task.id,
        deadline_title: title,
        code: "TIGHT_SCHEDULE_WARNING",
        message: `Not planned: "${task.stage_name}" for ${title} doesn't fit your daily limit (${maxTasks} sessions, ${maxMinutes} minutes).`,
        scheduled_date: candidateDate,
      });
      continue;
    }

    placed.push(placedTask);
    if (placedTask.deadline_id && !placedTask.is_finals_recall) {
      minDateByDeadline.set(placedTask.deadline_id, placedTask.scheduled_date);
    }
  }

  const allTasks = [...nonEveningOrHistorical, ...pinnedEvening, ...placed].sort((a, b) => {
    const dateCmp = a.scheduled_date.localeCompare(b.scheduled_date);
    if (dateCmp !== 0) return dateCmp;
    return compareTaskPriority(a, b);
  });

  return { tasks: allTasks, warnings };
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

  // A past exam generates nothing new, so its pending recalls must be carried over.
  const pastIds = new Set(
    deadlines.filter((d) => diffDays(today, toCalendarDate(d.due_date)) < 0).map((d) => d.id)
  );
  const preservedTasks = existing.filter(
    (t) =>
      (t.is_finals_recall && t.deadline_id !== null && pastIds.has(t.deadline_id)) ||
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

  const balanced = rebalanceSchedule([...preservedTasks, ...generatedTasks], {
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
 * Plans one new (or newly moved) deadline around the tasks that already exist. Nothing
 * existing is moved, renamed or removed: it only counts toward the daily limits.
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
  // The prefix keeps the pinned copies apart from the new tasks after balancing.
  const PINNED = "pinned:";
  const pinned = existing.map((t) => ({ ...t, id: PINNED + t.id, is_manual_override: true }));
  const fresh = generateDeadlineTasks(deadline, { ...options, today, existingTasks: existing });
  const weekly = buildWeeklyReviewTasks(
    courseDeadlines.filter((d) => d.course_id === deadline.course_id),
    pinned,
    existing,
    today,
    profile,
    options.idFactory ?? (() => defaultIdFactory("task"))
  );
  const added = [...fresh.tasks, ...weekly];
  const balanced = rebalanceSchedule([...pinned, ...added], {
    today,
    timeZone: options.timeZone,
    deadlines: courseDeadlines,
    profile,
  });
  return {
    tasks: [...existing, ...balanced.tasks.filter((t) => !t.id.startsWith(PINNED))].sort((a, b) =>
      a.scheduled_date.localeCompare(b.scheduled_date)
    ),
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
      level_units: getTaskLevelUnits(t),
    }));

  const balanced = rebalanceSchedule([...unaffected, ...rematerialized], {
    today,
    timeZone: options.timeZone,
    deadlines: options.deadlines,
    profile: options.profile,
  });

  const placedIds = new Set(balanced.tasks.map((t) => t.id));
  const placedCount = rematerialized.filter((t) => placedIds.has(t.id)).length;
  const warnings = [...balanced.warnings];

  for (const item of rematerialized) {
    if (!placedIds.has(item.id)) {
      const dl = item.deadline_id ? deadlineMap.get(item.deadline_id) : undefined;
      warnings.push({
        deadline_id: item.deadline_id ?? item.id,
        deadline_title: dl?.title ?? item.stage_name,
        code: "ROLLOVER_WARNING",
        message: `Missed task "${item.stage_name}" from ${item.rolled_over_from} could not be re-scheduled before its deadline under the ${options.profile?.maxRolloverPerDay ?? MAX_ROLLOVER_PER_DAY}/day rollover and ${options.profile?.maxTasksPerDay ?? MAX_TASKS_PER_DAY}/day task caps.`,
        scheduled_date: today,
      });
    }
  }

  return {
    tasks: [...historicalRolled, ...balanced.tasks].sort((a, b) =>
      a.scheduled_date.localeCompare(b.scheduled_date)
    ),
    rolledOverCount: historicalRolled.length,
    placedCount,
    warnings,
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
  let removedCount = 0;

  for (const task of allTasks) {
    const belongsToDeadline = task.deadline_id === updatedDeadline.id;
    const isMutablePending =
      belongsToDeadline && task.status === "PENDING" && !task.is_manual_override;

    if (isMutablePending) {
      removedCount += 1;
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
  });

  return {
    tasks: planned.tasks,
    preservedCount: keptTasks.length,
    removedCount,
    generatedCount: planned.tasks.length - keptTasks.length,
    warnings: planned.warnings,
  };
}
