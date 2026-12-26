"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarClock, Clock, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { GEMS, type GemName } from "@/lib/gems";
import type { CourseRecord, DeadlineRecord, StudyTaskRecord } from "@/lib/firestore";
import { suggestTypeFromTitle } from "@/lib/classify";
import {
  addDays,
  getStudyProfile,
  type DeadlineType,
  type StudyProfileId,
} from "@/lib/scheduler";

interface DeadlinesPostponeSectionProps {
  deadlines: DeadlineRecord[];
  courses: CourseRecord[];
  courseMap: Map<string, CourseRecord>;
  tasks: StudyTaskRecord[];
  today: string;
  /** The chosen study setting, used to show real lead times. */
  profileId?: StudyProfileId;
  postponingId: string | null;
  deletingId: string | null;
  onPostponeDeadline: (deadline: DeadlineRecord, newDueDate: string) => Promise<void>;
  onScheduleTbdDeadline?: (deadline: DeadlineRecord, newDueDate: string) => Promise<void>;
  onDeleteDeadline?: (deadline: DeadlineRecord) => Promise<void>;
  onChangeType?: (deadline: DeadlineRecord, type: DeadlineType) => void;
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

const DEADLINE_TYPE_LABEL: Record<DeadlineType, string> = {
  QUIZ: "Quiz",
  EXAM: "Exam",
  FINAL: "Midterm or final",
  PROJECT: "Project",
  ASSIGNMENT: "Assignment",
};

const FIELD_CLASS =
  "w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 [color-scheme:dark]";

function TypePicker({
  deadline,
  disabled,
  onChange,
}: {
  deadline: DeadlineRecord;
  disabled: boolean;
  onChange?: (deadline: DeadlineRecord, type: DeadlineType) => void;
}) {
  if (!onChange) {
    return <span className="text-xs text-zinc-500">{DEADLINE_TYPE_LABEL[deadline.type] ?? deadline.type}</span>;
  }
  return (
    <select
      value={deadline.type}
      disabled={disabled}
      aria-label={`Type of ${deadline.title}`}
      onChange={(e) => onChange(deadline, e.target.value as DeadlineType)}
      className="rounded-lg border border-[#27272A] bg-[#111114] px-1.5 py-1 text-xs text-zinc-300 disabled:opacity-50 [color-scheme:dark]"
    >
      {Object.entries(DEADLINE_TYPE_LABEL).map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function DeadlinesPostponeSection({
  deadlines,
  courses,
  courseMap,
  tasks,
  today,
  profileId,
  postponingId,
  deletingId,
  onPostponeDeadline,
  onScheduleTbdDeadline,
  onDeleteDeadline,
  onChangeType,
  onCreateDeadline,
}: DeadlinesPostponeSectionProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [newCourseName, setNewCourseName] = useState("");
  const [title, setTitle] = useState("");
  const [type, setType] = useState<DeadlineType>("EXAM");
  const [typeChosen, setTypeChosen] = useState(false);
  const [dueDate, setDueDate] = useState(addDays(today, 7));
  const [isTbd, setIsTbd] = useState(false);
  const [recommendedGem, setRecommendedGem] = useState<GemName>("Concept Explorer");
  const [submitting, setSubmitting] = useState(false);
  const [tbdDates, setTbdDates] = useState<Record<string, string>>({});

  const leadDays = getStudyProfile(profileId).lookbackDays;

  const handleTitleChange = (value: string) => {
    setTitle(value);
    const suggested = suggestTypeFromTitle(value);
    if (suggested && !typeChosen) setType(suggested);
  };

  const tbdDeadlines = deadlines.filter((d) => d.is_tbd || !d.due_date);
  const scheduledDeadlines = deadlines.filter((d) => !d.is_tbd && Boolean(d.due_date));

  const confirmDelete = (dl: DeadlineRecord) => {
    const warning = `Delete "${dl.title}" and all its study sessions, including finished ones? This can't be undone.`;
    if (window.confirm(warning)) void onDeleteDeadline?.(dl);
  };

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
      setTypeChosen(false);
      setNewCourseName("");
      setIsTbd(false);
      setShowAddForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Deadlines without a date yet */}
      {tbdDeadlines.length > 0 ? (
        <section className="rounded-xl border border-[#27272A] bg-[#111114] p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <Clock className="h-4 w-4 shrink-0 text-zinc-400" />
            <div>
              <h2 className="text-sm font-medium text-white">
                No date yet ({tbdDeadlines.length})
              </h2>
              <p className="text-xs text-zinc-400">
                Pick a date and your study plan builds backward from it.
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
                  className="flex flex-col justify-between gap-3 rounded-lg border border-[#27272A] bg-[#09090B] p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-300">
                        {course?.name ?? "Course"}
                      </span>
                      <div className="flex items-center gap-2">
                        <TypePicker
                          deadline={dl}
                          disabled={postponingId !== null || deletingId !== null}
                          onChange={onChangeType}
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Delete deadline"
                          aria-label={`Delete ${dl.title}`}
                          onClick={() => confirmDelete(dl)}
                          className={`rounded-lg border border-[#27272A] p-1 text-zinc-400 transition hover:border-red-900 hover:text-red-300 disabled:opacity-50 ${onDeleteDeadline ? "" : "hidden"}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <h3 className="mt-2 text-sm font-semibold text-white">{dl.title}</h3>
                    <Link
                      href={`/materials?course=${dl.course_id}&deadline=${dl.id}`}
                      className="mt-1 inline-block text-xs text-zinc-400 underline underline-offset-4 hover:text-zinc-200"
                    >
                      Materials
                    </Link>
                  </div>

                  <div className={`${onScheduleTbdDeadline ? "flex" : "hidden"} flex-wrap items-center gap-2 border-t border-[#27272A] pt-3`}>
                    <input
                      type="date"
                      value={pickedDate}
                      min={today}
                      disabled={isBusy}
                      aria-label={`Due date for ${dl.title}`}
                      onChange={(e) =>
                        setTbdDates((prev) => ({ ...prev, [dl.id]: e.target.value }))
                      }
                      className="flex-1 rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-1.5 text-xs tabular-nums text-zinc-100 outline-none focus:border-zinc-500 [color-scheme:dark]"
                    />
                    <button
                      type="button"
                      disabled={isBusy || !pickedDate}
                      onClick={() => void onScheduleTbdDeadline?.(dl, pickedDate)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
                    >
                      {postponingId === dl.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : null}
                      Set date
                    </button>
                  </div>
                  {!onScheduleTbdDeadline ? (
                    <div className="border-t border-[#27272A] pt-3">
                      <Link
                        href="/deadlines"
                        className="text-xs text-zinc-300 underline decoration-zinc-600 underline-offset-4 hover:text-white hover:decoration-zinc-300"
                      >
                        Set a date on the Deadlines page
                      </Link>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Scheduled deadlines */}
      <section className="rounded-xl border border-[#27272A] bg-[#111114] p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="h-4 w-4 shrink-0 text-zinc-400" />
            <div>
              <h2 className="text-sm font-medium text-white">Deadlines</h2>
              <p className="text-xs text-zinc-400">
                Change a date and your remaining tasks rebuild automatically.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#27272A] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
          >
            <Plus className="h-3.5 w-3.5 text-zinc-400" />
            Add deadline
          </button>
        </div>

        {showAddForm ? (
          <form
            onSubmit={(e) => void handleAddSubmit(e)}
            className="mb-4 space-y-3 rounded-lg border border-[#27272A] bg-[#09090B] p-4"
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Course</label>
                {courses.length > 0 ? (
                  <select
                    value={selectedCourseId || courses[0].id}
                    onChange={(e) => setSelectedCourseId(e.target.value)}
                    className={FIELD_CLASS}
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    <option value="__new__">+ New course…</option>
                  </select>
                ) : (
                  <input
                    type="text"
                    required
                    placeholder="e.g., Linear Algebra"
                    value={newCourseName}
                    onChange={(e) => setNewCourseName(e.target.value)}
                    className={FIELD_CLASS}
                  />
                )}
              </div>

              {selectedCourseId === "__new__" ? (
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">New course name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Linear Algebra"
                    value={newCourseName}
                    onChange={(e) => setNewCourseName(e.target.value)}
                    className={FIELD_CLASS}
                  />
                </div>
              ) : null}

              <div>
                <label className="mb-1 block text-xs text-zinc-400">Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Midterm 2"
                  value={title}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  className={FIELD_CLASS}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-zinc-400">Type</label>
                <select
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value as DeadlineType);
                    setTypeChosen(true);
                  }}
                  className={FIELD_CLASS}
                >
                  <option value="QUIZ">Quiz ({leadDays.QUIZ}-day plan)</option>
                  <option value="EXAM">Exam ({leadDays.EXAM}-day plan)</option>
                  <option value="FINAL">Midterm or final ({leadDays.FINAL}-day plan)</option>
                  <option value="PROJECT">Project (starts now)</option>
                  <option value="ASSIGNMENT">Assignment ({leadDays.ASSIGNMENT}-day plan)</option>
                </select>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-xs text-zinc-400">Due date</label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-400">
                    <input
                      type="checkbox"
                      checked={isTbd}
                      onChange={(e) => setIsTbd(e.target.checked)}
                      className="rounded border-[#27272A] bg-[#09090B] accent-zinc-100"
                    />
                    No date yet
                  </label>
                </div>
                <input
                  type="date"
                  required={!isTbd}
                  disabled={isTbd}
                  value={dueDate}
                  min={today}
                  onChange={(e) => setDueDate(e.target.value)}
                  className={`${FIELD_CLASS} disabled:opacity-40`}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-zinc-400">Tutor</label>
                <select
                  value={recommendedGem}
                  onChange={(e) => setRecommendedGem(e.target.value as GemName)}
                  className={FIELD_CLASS}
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
                className="rounded-lg border border-[#27272A] px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
              >
                {submitting ? "Saving..." : isTbd ? "Add without a date" : "Add and schedule"}
              </button>
            </div>
          </form>
        ) : null}

        {scheduledDeadlines.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#27272A] p-5 text-center text-xs text-zinc-400">
            No deadlines with dates yet. Add one above, or give a date to anything in your
            no-date list.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {scheduledDeadlines.map((dl) => {
              const course = courseMap.get(dl.course_id);
              const relatedTasks = tasks.filter(
                (t) =>
                  t.deadline_id === dl.id &&
                  t.status !== "ROLLED_OVER" &&
                  !t.unscheduled &&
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
                  className="flex flex-col justify-between gap-3 rounded-lg border border-[#27272A] bg-[#09090B] p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: course?.color ?? "#71717A" }}
                        />
                        <span className="text-xs font-medium text-zinc-300">
                          {course?.name ?? "Course"}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <TypePicker
                          deadline={dl}
                          disabled={postponingId !== null || deletingId !== null}
                          onChange={onChangeType}
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Delete deadline"
                          aria-label={`Delete ${dl.title}`}
                          onClick={() => confirmDelete(dl)}
                          className={`rounded-lg border border-[#27272A] p-1 text-zinc-400 transition hover:border-red-900 hover:text-red-300 disabled:opacity-50 ${onDeleteDeadline ? "" : "hidden"}`}
                        >
                          {deletingId === dl.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-red-300" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <h3 className="mt-2 text-sm font-semibold text-white">{dl.title}</h3>
                    <Link
                      href={`/materials?course=${dl.course_id}&deadline=${dl.id}`}
                      className="mt-1 inline-block text-xs text-zinc-400 underline underline-offset-4 hover:text-zinc-200"
                    >
                      Materials
                    </Link>

                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
                      <span className="tabular-nums">
                        {completedCount} done, {pendingPreExam} left
                      </span>
                      {recallTasks.length > 0 ? (
                        <span className="inline-flex items-center gap-1">
                          <ShieldCheck className="h-3 w-3 text-zinc-500" />
                          Recall at +14 and +30 days
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Reschedule date picker */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#27272A] pt-3">
                    <label
                      htmlFor={`postpone-${dl.id}`}
                      className="flex items-center gap-1.5 text-xs font-medium text-zinc-300"
                    >
                      {postponingId === dl.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" />
                      ) : null}
                      Due date
                    </label>
                    <input
                      id={`postpone-${dl.id}`}
                      type="date"
                      aria-label={`Change due date for ${dl.title}`}
                      value={dl.due_date}
                      disabled={isBusy}
                      onChange={(e) => handleDateChange(dl, e.target.value)}
                      className="w-full rounded-lg border border-[#27272A] bg-[#111114] px-2.5 py-2 text-sm tabular-nums text-zinc-100 outline-none transition focus:border-zinc-500 disabled:opacity-50 sm:w-auto sm:py-1.5 sm:text-xs [color-scheme:dark]"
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
