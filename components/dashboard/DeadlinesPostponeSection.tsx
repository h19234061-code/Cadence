"use client";

import { useState } from "react";
import { CalendarClock, Clock, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { GEMS, type GemName } from "@/lib/gems";
import type { CourseRecord, DeadlineRecord, StudyTaskRecord } from "@/lib/firestore";
import { addDays, type DeadlineType } from "@/lib/scheduler";

interface DeadlinesPostponeSectionProps {
  deadlines: DeadlineRecord[];
  courses: CourseRecord[];
  courseMap: Map<string, CourseRecord>;
  tasks: StudyTaskRecord[];
  today: string;
  postponingId: string | null;
  deletingId: string | null;
  onPostponeDeadline: (deadline: DeadlineRecord, newDueDate: string) => Promise<void>;
  onScheduleTbdDeadline: (deadline: DeadlineRecord, newDueDate: string) => Promise<void>;
  onDeleteDeadline: (deadline: DeadlineRecord) => Promise<void>;
  onCreateDeadline: (payload: {
    courseName: string;
    courseId?: string;
    title: string;
    type: DeadlineType;
    dueDate: string;
    isTbd: boolean;
    recommendedGem: GemName;
  }) => Promise<void>;
}

const DEADLINE_TYPE_STYLE: Record<DeadlineType, string> = {
  QUIZ: "border-cyan-500/30 bg-cyan-500/10 text-cyan-300",
  EXAM: "border-violet-500/30 bg-violet-500/10 text-violet-300",
  FINAL: "border-rose-500/30 bg-rose-500/10 text-rose-300",
  PROJECT: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  ASSIGNMENT: "border-amber-500/30 bg-amber-500/10 text-amber-300",
};

export function DeadlinesPostponeSection({
  deadlines,
  courses,
  courseMap,
  tasks,
  today,
  postponingId,
  deletingId,
  onPostponeDeadline,
  onScheduleTbdDeadline,
  onDeleteDeadline,
  onCreateDeadline,
}: DeadlinesPostponeSectionProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [newCourseName, setNewCourseName] = useState("");
  const [title, setTitle] = useState("");
  const [type, setType] = useState<DeadlineType>("EXAM");
  const [dueDate, setDueDate] = useState(addDays(today, 7));
  const [isTbd, setIsTbd] = useState(false);
  const [recommendedGem, setRecommendedGem] = useState<GemName>("Concept Explorer");
  const [submitting, setSubmitting] = useState(false);
  const [tbdDates, setTbdDates] = useState<Record<string, string>>({});

  const tbdDeadlines = deadlines.filter((d) => d.is_tbd || !d.due_date);
  const scheduledDeadlines = deadlines.filter((d) => !d.is_tbd && Boolean(d.due_date));

  const handleDateChange = (deadline: DeadlineRecord, nextValue: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextValue)) return;
    const year = Number(nextValue.slice(0, 4));
    if (year < 2020 || year > 2100) return;
    if (nextValue === deadline.due_date) return;
    void onPostponeDeadline(deadline, nextValue);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (!isTbd && !dueDate) return;

    const effectiveCourseId = selectedCourseId || courses[0]?.id || "";
    const existingCourse =
      effectiveCourseId === "__new__"
        ? undefined
        : courses.find((c) => c.id === effectiveCourseId);
    const courseName = existingCourse?.name ?? (newCourseName.trim() || "General Studies");

    setSubmitting(true);
    try {
      await onCreateDeadline({
        courseId: existingCourse?.id,
        courseName,
        title: title.trim(),
        type,
        dueDate: isTbd ? "" : dueDate,
        isTbd,
        recommendedGem,
      });
      setTitle("");
      setNewCourseName("");
      setIsTbd(false);
      setShowAddForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* TBD / Unscheduled Holding Queue */}
      {tbdDeadlines.length > 0 ? (
        <section className="rounded-2xl border border-amber-500/35 bg-amber-500/[0.06] p-5">
          <div className="mb-4 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/15 text-amber-300">
              <Clock className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-white">
                TBD / Unscheduled Queue ({tbdDeadlines.length})
              </h2>
              <p className="text-xs text-zinc-300">
                Tests or assignments without a due date yet. Assign a date below to auto-build your backward Levels 1–5 plan.
              </p>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {tbdDeadlines.map((dl) => {
              const course = courseMap.get(dl.course_id);
              const pickedDate = tbdDates[dl.id] ?? addDays(today, 5);
              const isBusy = postponingId === dl.id || deletingId === dl.id;

              return (
                <div
                  key={dl.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-amber-500/25 bg-[#090d16] p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-300">
                        {course?.name ?? "Course"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded border px-2 py-0.5 font-mono text-[10px] font-medium ${
                            DEADLINE_TYPE_STYLE[dl.type]
                          }`}
                        >
                          {dl.type} • TBD
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Delete deadline"
                          onClick={() => void onDeleteDeadline(dl)}
                          className="rounded-lg border border-white/10 p-1 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <h3 className="mt-2 text-sm font-semibold text-white">{dl.title}</h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                    <input
                      type="date"
                      value={pickedDate}
                      min={today}
                      disabled={isBusy}
                      onChange={(e) =>
                        setTbdDates((prev) => ({ ...prev, [dl.id]: e.target.value }))
                      }
                      className="flex-1 rounded-lg border border-white/15 bg-[#07090e] px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      disabled={isBusy || !pickedDate}
                      onClick={() => void onScheduleTbdDeadline(dl, pickedDate)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50"
                    >
                      {postponingId === dl.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : null}
                      Schedule Now
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Scheduled Deadlines & Postpone Exam */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
              <CalendarClock className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Deadlines &amp; Postpone Exam
              </h2>
              <p className="text-xs text-zinc-400">
                Pick a new date on any deadline to automatically rebuild uncompleted tasks, or delete completed tests.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
          >
            <Plus className="h-3.5 w-3.5 text-cyan-300" />
            Add Deadline
          </button>
        </div>

        {showAddForm ? (
          <form
            onSubmit={(e) => void handleAddSubmit(e)}
            className="mb-4 space-y-3 rounded-xl border border-white/10 bg-[#090d16] p-4"
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Course
                </label>
                {courses.length > 0 ? (
                  <select
                    value={selectedCourseId || courses[0].id}
                    onChange={(e) => setSelectedCourseId(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-cyan-500/50"
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    <option value="__new__">+ New Course…</option>
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    placeholder="e.g., Linear Algebra"
                    value={newCourseName}
                    onChange={(e) => setNewCourseName(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/50"
                  />
                )}
              </div>

              {selectedCourseId === "__new__" ? (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                    New Course Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Linear Algebra"
                    value={newCourseName}
                    onChange={(e) => setNewCourseName(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-cyan-500/50"
                  />
                </div>
              ) : null}

              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Assessment / Task Title
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Midterm 2"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/50"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Type
                </label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as DeadlineType)}
                  className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-cyan-500/50"
                >
                  <option value="QUIZ">QUIZ (4d window)</option>
                  <option value="EXAM">EXAM (7d window)</option>
                  <option value="FINAL">FINAL (12d window)</option>
                  <option value="PROJECT">PROJECT (Immediate)</option>
                  <option value="ASSIGNMENT">ASSIGNMENT (2d window)</option>
                </select>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[11px] font-medium text-zinc-400">
                    Due Date
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-amber-300">
                    <input
                      type="checkbox"
                      checked={isTbd}
                      onChange={(e) => setIsTbd(e.target.checked)}
                      className="rounded border-white/20 bg-[#07090e]"
                    />
                    No Due Date (TBD)
                  </label>
                </div>
                <input
                  type="date"
                  required={!isTbd}
                  disabled={isTbd}
                  value={dueDate}
                  min={today}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-cyan-500/50 disabled:opacity-40"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Recommended Gem
                </label>
                <select
                  value={recommendedGem}
                  onChange={(e) => setRecommendedGem(e.target.value as GemName)}
                  className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-cyan-500/50"
                >
                  {GEMS.map((g) => (
                    <option key={g.id} value={g.name}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
              >
                {submitting
                  ? "Saving..."
                  : isTbd
                  ? "Add to TBD Queue"
                  : "Create & Schedule"}
              </button>
            </div>
          </form>
        ) : null}

        {scheduledDeadlines.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.015] p-5 text-center text-xs text-zinc-400">
            No dated deadlines scheduled yet. Add a deadline above or assign a date to an item in your TBD Queue.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {scheduledDeadlines.map((dl) => {
              const course = courseMap.get(dl.course_id);
              const relatedTasks = tasks.filter(
                (t) =>
                  t.deadline_id === dl.id &&
                  t.status !== "ROLLED_OVER" &&
                  t.task_type !== "COLD_REVIEW"
              );
              const completedCount = relatedTasks.filter((t) => t.status === "COMPLETED").length;
              const pendingPreExam = relatedTasks.filter(
                (t) => t.status === "PENDING" && !t.is_finals_recall
              ).length;
              const recallTasks = relatedTasks.filter((t) => t.is_finals_recall);
              const isBusy = postponingId === dl.id || deletingId === dl.id;

              return (
                <div
                  key={dl.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#090d16] p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: course?.color ?? "#10B981" }}
                        />
                        <span className="text-xs font-medium text-zinc-300">
                          {course?.name ?? "Course"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded border px-2 py-0.5 font-mono text-[10px] font-medium ${
                            DEADLINE_TYPE_STYLE[dl.type]
                          }`}
                        >
                          {dl.type}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Mark Done / Delete Deadline"
                          onClick={() => void onDeleteDeadline(dl)}
                          className="rounded-lg border border-white/10 p-1 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                        >
                          {deletingId === dl.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-rose-300" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <h3 className="mt-2 text-sm font-semibold text-white">{dl.title}</h3>

                    <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
                      <span>
                        Completed:{" "}
                        <strong className="font-mono text-emerald-300">{completedCount}</strong>
                      </span>
                      <span>•</span>
                      <span>
                        Remaining stages:{" "}
                        <strong className="font-mono text-zinc-200">{pendingPreExam}</strong>
                      </span>
                      {recallTasks.length > 0 ? (
                        <>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1 text-emerald-300/90">
                            <ShieldCheck className="h-3 w-3" />
                            +14d / +30d Recall
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {/* Postpone Exam Date Picker */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                    <label
                      htmlFor={`postpone-${dl.id}`}
                      className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300"
                    >
                      {postponingId === dl.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
                      ) : null}
                      Postpone Exam
                    </label>
                    <input
                      id={`postpone-${dl.id}`}
                      type="date"
                      aria-label={`Postpone Exam date for ${dl.title}`}
                      value={dl.due_date}
                      disabled={isBusy}
                      onChange={(e) => handleDateChange(dl, e.target.value)}
                      className="w-full rounded-lg border border-white/15 bg-[#07090e] px-2.5 py-2 font-mono text-sm text-zinc-100 outline-none transition focus:border-cyan-400 disabled:opacity-50 sm:w-auto sm:py-1.5 sm:text-xs"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
