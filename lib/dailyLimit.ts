import type { StudyTaskRecord } from "@/lib/firestore";

/**
 * Picks what fits in the minutes you have. Most urgent first (priority, then nearest due date);
 * a task too long for the time left is passed over so shorter ones can still fit.
 * Nothing is moved or deleted.
 */
export function fitToLimit(tasks: StudyTaskRecord[], minutes: number, today: string) {
  const open = tasks
    .filter(
      (t) =>
        t.status === "PENDING" &&
        !t.unscheduled &&
        (t.scheduled_date === today || (t.task_type === "COLD_REVIEW" && t.scheduled_date < today))
    )
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
        a.duration_mins - b.duration_mins
    );
  const fits: StudyTaskRecord[] = [];
  const over: StudyTaskRecord[] = [];
  let used = 0;
  for (const task of open) {
    if (used + task.duration_mins <= minutes) {
      fits.push(task);
      used += task.duration_mins;
    } else {
      over.push(task);
    }
  }
  return { fits, over, used };
}
