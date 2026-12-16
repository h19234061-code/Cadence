"use client";

import Link from "next/link";
import { Loader2, Play, RefreshCw } from "lucide-react";
import type { CourseRecord, StudyTaskRecord } from "@/lib/firestore";
import { tutorHrefForTask } from "@/lib/taskLinks";

interface TodayPlanProps {
  coldReviews: StudyTaskRecord[];
  todayMissions: StudyTaskRecord[];
  allTasks: StudyTaskRecord[];
  courseMap: Map<string, CourseRecord>;
  today: string;
  missedCount: number;
  syncing: boolean;
  rollingOver: boolean;
  lastSynced: string | null;
  onSync: () => void;
  onRollover: () => void;
}

function formatMinutes(total: number): string {
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
}

function syncLabel(iso: string | null): string {
  if (!iso) return "Not synced yet";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Not synced yet";
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return `Last synced today at ${time}`;
  return `Last synced ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

function dateLabel(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

export function TodayPlan({
  coldReviews,
  todayMissions,
  allTasks,
  courseMap,
  today,
  missedCount,
  syncing,
  rollingOver,
  lastSynced,
  onSync,
  onRollover,
}: TodayPlanProps) {
  const pendingReviews = coldReviews
    .filter((t) => t.status === "PENDING")
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
  const pendingMissions = todayMissions
    .filter((t) => t.status === "PENDING")
    .sort((a, b) => a.priority - b.priority);
  const items = [...pendingReviews, ...pendingMissions];

  const totalMinutes = items.reduce((sum, t) => sum + t.duration_mins, 0);
  const doneToday =
    todayMissions.filter((t) => t.status === "COMPLETED").length +
    coldReviews.filter((t) => t.status === "COMPLETED" && t.scheduled_date === today).length;

  const nextUp = allTasks
    .filter(
      (t) =>
        t.status === "PENDING" && t.scheduled_date > today && t.task_type !== "COLD_REVIEW"
    )
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date))[0];

  const first = items[0];

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white">Today&rsquo;s plan</h2>
          <p className="mt-1 text-sm text-zinc-400">
            {items.length > 0
              ? `${items.length} ${items.length === 1 ? "thing" : "things"} to do, about ${formatMinutes(
                  totalMinutes
                )}.`
              : doneToday > 0
              ? "You're done for today. Nice work."
              : "Nothing planned yet. Sync to pull in your deadlines."}
          </p>
        </div>

        <div className="flex w-full flex-col items-stretch gap-1.5 sm:w-auto sm:items-end">
          <button
            type="button"
            onClick={onSync}
            disabled={syncing}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-white disabled:opacity-60"
          >
            {syncing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            {syncing ? "Syncing..." : "Sync"}
          </button>
          <span className="text-xs text-zinc-500 sm:text-right">{syncLabel(lastSynced)}</span>
        </div>
      </div>

      {items.length > 0 ? (
        <>
          <ol className="mt-5 space-y-2">
            {items.slice(0, 6).map((task, index) => {
              const course = courseMap.get(task.course_id);
              const isReview = task.task_type === "COLD_REVIEW";
              return (
                <li
                  key={task.id}
                  className="flex items-center gap-3 rounded-lg border border-[#27272A] bg-[#09090B] px-3.5 py-2.5"
                >
                  <span className="w-4 shrink-0 text-sm tabular-nums text-zinc-500">
                    {index + 1}.
                  </span>
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: course?.color ?? "#71717A" }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-zinc-100">
                      {task.stage_name}
                    </p>
                    <p className="truncate text-xs text-zinc-500">
                      {isReview ? "Morning review" : "Evening mission"}
                      {course ? `, ${course.name}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs tabular-nums text-zinc-400">
                    {task.duration_mins} min
                  </span>
                </li>
              );
            })}
          </ol>
          {items.length > 6 ? (
            <p className="mt-2 text-xs text-zinc-500">
              and {items.length - 6} more below.
            </p>
          ) : null}

          {first ? (
            <Link
              href={tutorHrefForTask(first, courseMap.get(first.course_id)?.name)}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#27272A] px-4 py-2.5 text-sm font-medium text-zinc-100 transition hover:bg-[#18181B] hover:text-white sm:w-auto"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Start with {first.task_type === "COLD_REVIEW" ? "the morning review" : "the first mission"}
            </Link>
          ) : null}
        </>
      ) : nextUp ? (
        <p className="mt-4 text-sm text-zinc-400">
          Next up: <span className="text-zinc-200">{nextUp.stage_name}</span> on{" "}
          {dateLabel(nextUp.scheduled_date)}.
        </p>
      ) : null}

      {missedCount > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-900/50 bg-amber-950/20 px-3.5 py-2.5">
          <p className="text-xs text-amber-200">
            You missed {missedCount} {missedCount === 1 ? "task" : "tasks"} from earlier days.
          </p>
          <button
            type="button"
            onClick={onRollover}
            disabled={rollingOver}
            className="inline-flex items-center gap-1.5 rounded-md border border-amber-900/60 px-2.5 py-1 text-xs font-medium text-amber-100 transition hover:bg-amber-950/50 disabled:opacity-60"
          >
            {rollingOver ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
            Move them forward
          </button>
        </div>
      ) : null}
    </section>
  );
}
