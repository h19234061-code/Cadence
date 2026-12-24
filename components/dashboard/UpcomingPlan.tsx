"use client";

import type { CourseRecord, DeadlineRecord, StudyTaskRecord } from "@/lib/firestore";
import { addDays, diffDays } from "@/lib/scheduler";

interface UpcomingPlanProps {
  tasks: StudyTaskRecord[];
  deadlines: DeadlineRecord[];
  courseMap: Map<string, CourseRecord>;
  today: string;
}

const TYPE_LABEL: Record<string, string> = {
  QUIZ: "Quiz",
  EXAM: "Exam",
  FINAL: "Midterm or final",
  PROJECT: "Project",
  ASSIGNMENT: "Assignment",
};

function formatHours(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} h`;
}

function dayLabel(date: string, today: string): string {
  if (diffDays(today, date) === 1) return "Tomorrow";
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

export function UpcomingPlan({ tasks, deadlines, courseMap, today }: UpcomingPlanProps) {
  const end = addDays(today, 7);

  const days = new Map<string, { tasks: StudyTaskRecord[]; due: DeadlineRecord[] }>();
  const bucket = (date: string) => {
    let entry = days.get(date);
    if (!entry) {
      entry = { tasks: [], due: [] };
      days.set(date, entry);
    }
    return entry;
  };

  for (const task of tasks) {
    if (task.status !== "PENDING") continue;
    if (task.scheduled_date <= today || task.scheduled_date > end) continue;
    bucket(task.scheduled_date).tasks.push(task);
  }
  for (const dl of deadlines) {
    if (dl.is_tbd || !dl.due_date) continue;
    if (dl.due_date <= today || dl.due_date > end) continue;
    bucket(dl.due_date).due.push(dl);
  }

  const orderedDays = Array.from(days.entries()).sort(([a], [b]) => a.localeCompare(b));
  if (orderedDays.length === 0) return null;

  const plannedMinutes = orderedDays.reduce(
    (sum, [, entry]) => sum + entry.tasks.reduce((s2, t) => s2 + t.duration_mins, 0),
    0
  );

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-5">
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-white">Coming up</h2>
        <p className="text-xs text-zinc-400">
          The next 7 days: about {formatHours(plannedMinutes)} of study planned.
        </p>
      </div>

      <div className="space-y-4">
        {orderedDays.map(([date, entry]) => {
          const sortedTasks = [...entry.tasks].sort((a, b) => {
            const coldA = a.task_type === "COLD_REVIEW" ? 0 : 1;
            const coldB = b.task_type === "COLD_REVIEW" ? 0 : 1;
            return coldA !== coldB ? coldA - coldB : a.priority - b.priority;
          });

          return (
            <div key={date} className="rounded-lg border border-[#27272A] bg-[#09090B] p-3.5">
              <p className="text-xs font-medium text-zinc-300">{dayLabel(date, today)}</p>

              <ul className="mt-2 space-y-1.5">
                {entry.due.map((dl) => (
                  <li key={dl.id} className="text-xs font-medium text-amber-200">
                    Due: {dl.title} ({TYPE_LABEL[dl.type] ?? dl.type})
                  </li>
                ))}
                {sortedTasks.map((task) => {
                  const course = courseMap.get(task.course_id);
                  return (
                    <li key={task.id} className="flex items-center gap-2.5 text-xs">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: course?.color ?? "#71717A" }}
                      />
                      <span className="min-w-0 flex-1 truncate text-zinc-200">
                        {task.stage_name}
                      </span>
                      <span className="shrink-0 tabular-nums text-zinc-500">
                        {task.duration_mins} min
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
