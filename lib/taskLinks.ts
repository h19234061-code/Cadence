import type { StudyTaskRecord } from "@/lib/firestore";

/** Link that opens a study task in the tutor, same shape the dashboard cards use. */
export function tutorHrefForTask(task: StudyTaskRecord, courseName?: string): string {
  const isColdReview = task.task_type === "COLD_REVIEW";
  const prompt = isColdReview
    ? task.cold_review_prompt ??
      `COLD REVIEW (${courseName ?? "Study"}): Recall key definitions, edge cases, and past mistakes for ${task.stage_name} without notes.`
    : task.cold_review_prompt ??
      task.evening_focus ??
      `Guide me through ${task.stage_name} for ${courseName ?? "this course"}.`;
  const mode = isColdReview ? "COLD_REVIEW" : "MASTERY_LADDER";

  return `/tutor?taskId=${encodeURIComponent(task.id)}&gem=${encodeURIComponent(
    task.recommended_gem
  )}&mode=${mode}${
    task.deadline_id ? `&deadlineId=${encodeURIComponent(task.deadline_id)}` : ""
  }&stage=${encodeURIComponent(task.stage_name)}&prompt=${encodeURIComponent(
    prompt
  )}`;
}
