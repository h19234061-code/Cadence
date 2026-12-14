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
}

const TASK_TYPE_BADGE: Record<string, string> = {
  STUDY: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  FINALS_PREP: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  PROJECT: "border-cyan-500/30 bg-cyan-500/10 text-cyan-300",
  HW: "border-amber-500/30 bg-amber-500/10 text-amber-300",
};

export function EveningMissionsSection({
  todayMissions,
  courseMap,
  busyTaskId,
  onToggleStatus,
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
    <section className="rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-violet-500/30 bg-violet-500/10 text-violet-300">
            <Flame className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-white">Evening Study Missions</h2>
            <p className="text-xs text-zinc-400">
              Grouped by class list &amp; priority • Hard cap of {MAX_TASKS_PER_DAY} evening tasks/day
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] text-zinc-300">
            {completedCount}/{todayMissions.length} Done • Cap {todayMissions.length}/{MAX_TASKS_PER_DAY}
          </span>
        </div>
      </div>

      {classGroups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.015] p-6 text-center">
          <p className="text-sm font-medium text-zinc-200">
            No Evening Study Missions scheduled for today
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
            Add an upcoming deadline below or load the sample study week to populate your backward-scheduled missions.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {classGroups.map(([courseId, courseTasks]) => {
            const course = courseMap.get(courseId);
            const accent = course?.color ?? "#8B5CF6";

            return (
              <div
                key={courseId}
                className="rounded-xl border border-white/[0.07] bg-[#090d16] p-4"
              >
                {/* Class Header */}
                <div className="mb-3 flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: accent }}
                    />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                      {course?.name ?? "General Course"}
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500">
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
                        className={`flex flex-col gap-3 rounded-xl border p-3.5 transition sm:flex-row sm:items-center sm:justify-between ${
                          isCompleted
                            ? "border-emerald-500/20 bg-emerald-500/[0.04]"
                            : "border-white/[0.07] bg-white/[0.02] hover:border-white/[0.14]"
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <button
                            type="button"
                            disabled={busyTaskId === task.id}
                            onClick={() => void onToggleStatus(task)}
                            className="mt-0.5 shrink-0 text-zinc-400 transition hover:text-emerald-300 disabled:opacity-50"
                            aria-label={isCompleted ? "Mark task pending" : "Mark task completed"}
                          >
                            {isCompleted ? (
                              <CheckCircle2 className="h-5 w-5 text-emerald-400" />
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

                              <span
                                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                  TASK_TYPE_BADGE[task.task_type] ??
                                  "border-white/10 bg-white/5 text-zinc-300"
                                }`}
                              >
                                {task.task_type}
                              </span>

                              {task.level_target ? (
                                <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                                  L{task.level_target}
                                </span>
                              ) : null}

                              {task.rolled_over_from ? (
                                <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                                  <RotateCcw className="h-2.5 w-2.5" />
                                  From {task.rolled_over_from}
                                </span>
                              ) : null}
                            </div>

                            {task.evening_focus ? (
                              <p className="text-xs text-zinc-400">{task.evening_focus}</p>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                              <span className="font-mono text-zinc-400">
                                P{task.priority}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {task.duration_mins}m
                              </span>
                              <span className="text-cyan-300/90">{task.recommended_gem}</span>
                            </div>
                          </div>
                        </div>

                        <Link
                          href={tutorHref}
                          className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20 sm:w-auto sm:py-1.5"
                        >
                          Start with Gem
                          <ArrowRight className="h-3.5 w-3.5" />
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
