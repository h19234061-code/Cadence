import { doc, setDoc } from "firebase/firestore";
import { pickSubjectGem } from "@/lib/classify";
import { db } from "@/lib/firebase";
import type { StudyTaskRecord } from "@/lib/firestore";
import { addDays, toCalendarDate } from "@/lib/scheduler";

/** A short from-memory review for tomorrow. One per class, topic and day, so repeats don't pile up. */
export function buildMissedReview(courseId: string, topic: string, today: string): StudyTaskRecord {
  const slug = topic.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60);
  const date = addDays(today, 1);
  const now = new Date().toISOString();
  return {
    id: `missed_${courseId}_${slug}_${date}`,
    deadline_id: null,
    course_id: courseId,
    scheduled_date: date,
    stage_name: `Missed topic: ${topic}`,
    task_type: "COLD_REVIEW",
    duration_mins: 15,
    priority: 1,
    status: "PENDING",
    evening_focus: null,
    cold_review_prompt: `COLD REVIEW: You missed "${topic}". Without notes, explain it and solve one problem on it.`,
    recommended_gem: pickSubjectGem(topic.toLowerCase()) ?? "Concept Explorer",
    level_target: null,
    level_units: 0,
    is_manual_override: true,
    rolled_over_from: null,
    due_date: null,
    is_finals_recall: false,
    created_at: now,
    updated_at: now,
  };
}

/** Saves the review without making the screen wait, so it also works offline. */
export function scheduleMissedReview(uid: string, courseId: string, topic: string): void {
  if (!db || !courseId || courseId === "general" || courseId === "unassigned") return;
  const task = buildMissedReview(courseId, topic, toCalendarDate(new Date()));
  void setDoc(doc(db, "users", uid, "study_tasks", task.id), task).catch((err) => console.error(err));
}
