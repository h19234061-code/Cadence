"use client";

import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Clock,
  Flame,
  RotateCcw,
} from "lucide-react";
import type { CourseRecord, StudyTaskRecord } from "@/lib/firestore";
import { MAX_TASKS_PER_DAY } from "@/lib/scheduler";

interface EveningMissionsSectionProps {
  todayMissions: StudyTaskRecord[];
  courseMap: Map<string, CourseRecord>;
  busyTaskId: string | null;
  onToggleStatus: (task: StudyTaskRecord) => Promise<void>;
  /** Nightly limit shown in the header. Defaults to the standard limit. */
  maxPerNight?: number;
}

const TASK_TYPE_LABEL: Record<string, string> = {
  STUDY: "Study",
  FINALS_PREP: "Finals prep",
  PROJECT: "Project",
  HW: "Homework",
};

export function EveningMissionsSection({
  todayMissions,
  courseMap,
  busyTaskId,
  onToggleStatus,
  maxPerNight = MAX_TASKS_PER_DAY,
}: EveningMissionsSectionProps) {
  // Group today's Evening Study Missions by class (course_id)
  const groupedByCourse = new Map<string, StudyTaskRecord[]>();
  const sortedMissions = [...todayMissions].sort((a, b) => a.priority - b.priority);

  for (const task of sortedMissions) {
    const bucket = groupedByCourse.get(task.course_id) ?? [];
    bucket.push(task);
    groupedByCourse.set(task.course_id, bucket);
  }

  const classGroups = Array.from(groupedByCourse.entries()).sort(([, tasksA], [, tasksB]) => {
    const minA = Math.min(...tasksA.map((t) => t.priority));
    const minB = Math.min(...tasksB.map((t) => t.priority));
    return minA - minB;
  });

  const completedCount = todayMissions.filter((t) => t.status === "COMPLETED").length;

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Flame className="h-4 w-4 shrink-0 text-zinc-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">Evening Study Missions</h2>
            <p className="text-xs text-zinc-400">
              Grouped by class, up to {maxPerNight} a night.
            </p>
          </div>
        </div>

        <span className="text-xs tabular-nums text-zinc-500">
          {completedCount} of {todayMissions.length} done
        </span>
      </div>

      {classGroups.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#27272A] p-6 text-center">
          <p className="text-sm font-medium text-zinc-200">Nothing to study tonight</p>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
            Add a deadline below and your study plan will fill in automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {classGroups.map(([courseId, courseTasks]) => {
            const course = courseMap.get(courseId);
            const accent = course?.color ?? "#71717A";

            return (
              <div
                key={courseId}
                className="rounded-lg border border-[#27272A] bg-[#09090B] p-4"
              >
                {/* Class Header */}
                <div className="mb-3 flex items-center justify-between gap-2 border-b border-[#27272A] pb-2.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: accent }}
                    />
                    <h3 className="text-sm font-medium text-zinc-100">
                      {course?.name ?? "General course"}
                    </h3>
                  </div>
                  <span className="text-xs tabular-nums text-zinc-500">
                    {courseTasks.length} {courseTasks.length === 1 ? "mission" : "missions"}
                  </span>
                </div>

                {/* Missions inside this class */}
                <div className="space-y-2.5">
                  {courseTasks.map((task) => {
                    const isCompleted = task.status === "COMPLETED";
                    const mode = "MASTERY_LADDER";
                    const promptHint =
                      task.cold_review_prompt ??
                      task.evening_focus ??
                      `Guide me through ${task.stage_name} for ${course?.name ?? "this course"}.`;
                    const tutorHref = `/tutor?taskId=${encodeURIComponent(
                      task.id
                    )}&gem=${encodeURIComponent(
                      task.recommended_gem
                    )}&mode=${mode}&stage=${encodeURIComponent(
                      task.stage_name
                    )}&prompt=${encodeURIComponent(promptHint)}`;

                    return (
                      <div
                        key={task.id}
                        className={`flex flex-col gap-3 rounded-lg border border-[#27272A] bg-[#111114] p-3.5 transition sm:flex-row sm:items-center sm:justify-between ${
                          isCompleted ? "opacity-60" : "hover:border-zinc-600"
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={() => void onToggleStatus(task)}
                            className="mt-0.5 shrink-0 text-zinc-400 transition hover:text-white disabled:opacity-50"
                            aria-label={isCompleted ? "Mark as not done" : "Mark as done"}
                          >
                            {isCompleted ? (
                              <CheckCircle2 className="h-5 w-5 text-zinc-100" />
                            ) : (
                              <Circle className="h-5 w-5" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-sm font-medium ${
                                  isCompleted ? "text-zinc-400 line-through" : "text-white"
                                }`}
                              >
                                {task.stage_name}
                              </span>

                              <span className="rounded border border-[#27272A] px-1.5 py-0.5 text-[11px] text-zinc-400">
                                {TASK_TYPE_LABEL[task.task_type] ?? task.task_type}
                              </span>

                              {task.level_target ? (
                                <span className="rounded border border-[#27272A] px-1.5 py-0.5 text-[11px] tabular-nums text-zinc-400">
                                  Level {task.level_target}
                                </span>
                              ) : null}

                              {task.rolled_over_from ? (
                                <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                                  <RotateCcw className="h-2.5 w-2.5" />
                                  Moved from {task.rolled_over_from}
                                </span>
                              ) : null}
                            </div>

                            {task.evening_focus ? (
                              <p className="text-xs text-zinc-400">{task.evening_focus}</p>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Clock className="h-3 w-3" />
                                {task.duration_mins} min
                              </span>
                              <span>{task.recommended_gem}</span>
                            </div>
                          </div>
                        </div>

                        <Link
                          href={tutorHref}
                          className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#27272A] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white sm:w-auto sm:py-1.5"
                        >
                          Start
                          <ArrowRight className="h-3.5 w-3.5 text-zinc-400" />
                        </Link>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
