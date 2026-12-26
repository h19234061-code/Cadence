import { doc, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { settleWrite } from "@/lib/settleWrite";
import type {
  DeadlineRecord,
  StudyTaskRecord,
  WeaknessLogRecord,
} from "@/lib/firestore";
import { diffDays } from "@/lib/scheduler";

/**
 * Morning Cold Reviews are planned automatically from the existing study schedule:
 * on any day you have a study session for a quiz/exam/final, and you also studied it on an
 * earlier day, the morning starts with a short from-memory review of that earlier session.
 *
 * These reviews are plain COLD_REVIEW tasks (same shape as the ones you add by hand), so
 * the scheduler and the schedule math are untouched. IDs are deterministic
 * (auto_cold_<deadline>_<date>), which makes saving them safe to repeat.
 */
export const AUTO_COLD_PREFIX = "auto_cold_";

const MAX_REVIEWS_PER_DAY = 2;
const LOOKAHEAD_DAYS = 7;
const REVIEWABLE_TYPES = new Set<string>(["QUIZ", "EXAM", "FINAL"]);

export interface AutoColdReviewPlan {
  toCreate: StudyTaskRecord[];
  toDelete: string[];
}

export function planAutoColdReviews(params: {
  deadlines: DeadlineRecord[];
  tasks: StudyTaskRecord[];
  weaknessLogs: WeaknessLogRecord[];
  today: string;
}): AutoColdReviewPlan {
  const { deadlines, tasks, weaknessLogs, today } = params;
  const now = new Date().toISOString();

  // Reviews you added yourself count toward the daily limit.
  const manualPerDay = new Map<string, number>();
  for (const t of tasks) {
    if (
      t.task_type === "COLD_REVIEW" &&
      t.status !== "ROLLED_OVER" &&
      !t.id.startsWith(AUTO_COLD_PREFIX)
    ) {
      manualPerDay.set(t.scheduled_date, (manualPerDay.get(t.scheduled_date) ?? 0) + 1);
    }
  }

  const dated = deadlines
    .filter(
      (d) =>
        !d.is_tbd &&
        Boolean(d.due_date) &&
        REVIEWABLE_TYPES.has(d.type) &&
        diffDays(today, d.due_date) >= 0
    )
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const desired = new Map<string, StudyTaskRecord>();
  const autoPerDay = new Map<string, number>();

  for (const dl of dated) {
    const prep = tasks.filter(
      (t) =>
        t.deadline_id === dl.id &&
        !t.is_finals_recall &&
        t.task_type !== "COLD_REVIEW" &&
        t.status !== "ROLLED_OVER" &&
        !t.unscheduled
    );

    const byDate = new Map<string, StudyTaskRecord[]>();
    for (const t of prep) {
      const bucket = byDate.get(t.scheduled_date) ?? [];
      bucket.push(t);
      byDate.set(t.scheduled_date, bucket);
    }
    const dates = Array.from(byDate.keys()).sort();

    for (let i = 1; i < dates.length; i += 1) {
      const date = dates[i];
      const daysAway = diffDays(today, date);
      if (daysAway < 0 || daysAway > LOOKAHEAD_DAYS) continue;

      const used = (manualPerDay.get(date) ?? 0) + (autoPerDay.get(date) ?? 0);
      if (used >= MAX_REVIEWS_PER_DAY) continue;

      const previousStages = (byDate.get(dates[i - 1]) ?? [])
        .map((t) => t.stage_name)
        .join("; ");
      const weakConcepts = Array.from(
        new Set(
          weaknessLogs
            .filter(
              (w) =>
                !w.resolved &&
                (w.deadline_id === dl.id || w.course_id === dl.course_id)
            )
            .map((w) => w.concept)
        )
      ).slice(0, 3);

      const prompt =
        `COLD REVIEW (${dl.title}): Without notes, recall what you studied last time (${previousStages}). ` +
        `Explain the key ideas in your own words, then solve one problem from memory.` +
        (weakConcepts.length > 0 ? ` Also revisit: ${weakConcepts.join(", ")}.` : "");

      const id = `${AUTO_COLD_PREFIX}${dl.id}_${date}`;
      desired.set(id, {
        id,
        deadline_id: dl.id,
        course_id: dl.course_id,
        scheduled_date: date,
        stage_name: `Morning Cold Review: ${dl.title}`,
        task_type: "COLD_REVIEW",
        duration_mins: 10,
        priority: 1,
        status: "PENDING",
        evening_focus: null,
        cold_review_prompt: prompt,
        recommended_gem: dl.recommended_gem,
        level_target: null,
        level_units: 0,
        is_manual_override: false,
        rolled_over_from: null,
        due_date: dl.due_date,
        is_finals_recall: false,
        created_at: now,
        updated_at: now,
      });
      autoPerDay.set(date, (autoPerDay.get(date) ?? 0) + 1);
    }
  }

  const existingIds = new Set(tasks.map((t) => t.id));
  const toCreate = Array.from(desired.values()).filter((t) => !existingIds.has(t.id));

  // Remove upcoming auto reviews that no longer match the plan (e.g. a session moved).
  const toDelete = tasks
    .filter(
      (t) =>
        t.id.startsWith(AUTO_COLD_PREFIX) &&
        t.status === "PENDING" &&
        t.scheduled_date >= today &&
        !desired.has(t.id)
    )
    .map((t) => t.id);

  return { toCreate, toDelete };
}

/** Saves only the changed review documents; every other task is left alone. */
export async function applyAutoColdReviewChanges(
  uid: string,
  plan: AutoColdReviewPlan
): Promise<void> {
  if (!db || (plan.toCreate.length === 0 && plan.toDelete.length === 0)) return;
  const batch = writeBatch(db);
  for (const id of plan.toDelete) {
    batch.delete(doc(db, "users", uid, "study_tasks", id));
  }
  for (const review of plan.toCreate) {
    batch.set(
      doc(db, "users", uid, "study_tasks", review.id),
      review as unknown as { [field: string]: unknown }
    );
  }
  await settleWrite(batch.commit());
}
