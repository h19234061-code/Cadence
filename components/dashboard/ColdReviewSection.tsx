"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Brain,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Play,
  Plus,
} from "lucide-react";
import { GEMS, type GemName } from "@/lib/gems";
import type { CourseRecord, StudyTaskRecord } from "@/lib/firestore";

interface ColdReviewSectionProps {
  coldReviews: StudyTaskRecord[];
  courseMap: Map<string, CourseRecord>;
  busyTaskId: string | null;
  onToggleStatus: (task: StudyTaskRecord) => Promise<void>;
  onCreateColdReview: (payload: {
    courseId: string;
    stageName: string;
    prompt: string;
    recommendedGem: GemName;
  }) => Promise<void>;
}

const FIELD_CLASS =
  "w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500";

export function ColdReviewSection({
  coldReviews,
  courseMap,
  busyTaskId,
  onToggleStatus,
  onCreateColdReview,
}: ColdReviewSectionProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [courseId, setCourseId] = useState<string>("");
  const [stageName, setStageName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [recommendedGem, setRecommendedGem] = useState<GemName>("Concept Explorer");
  const [submitting, setSubmitting] = useState(false);

  const courses = Array.from(courseMap.values());
  const effectiveCourseId = courseId || courses[0]?.id || "general";

  const handleCopy = async (taskId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(taskId);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setCopiedId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stageName.trim() || !prompt.trim()) return;
    setSubmitting(true);
    try {
      await onCreateColdReview({
        courseId: effectiveCourseId,
        stageName: stageName.trim(),
        prompt: prompt.trim(),
        recommendedGem,
      });
      setStageName("");
      setPrompt("");
      setShowForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  const pendingCount = coldReviews.filter((c) => c.status === "PENDING").length;

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Brain className="h-4 w-4 shrink-0 text-zinc-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">Morning Cold Review</h2>
            <p className="text-xs text-zinc-400">
              Quiz yourself from memory before opening your notes.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs tabular-nums text-zinc-500">{pendingCount} to do</span>
          <button
            type="button"
            onClick={() => setShowForm((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#27272A] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
          >
            <Plus className="h-3.5 w-3.5 text-zinc-400" />
            Add review
          </button>
        </div>
      </div>

      {showForm ? (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="mb-4 space-y-3 rounded-lg border border-[#27272A] bg-[#09090B] p-4"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Course</label>
              <select
                value={effectiveCourseId}
                onChange={(e) => {
                  setCourseId(e.target.value);
                  const c = courseMap.get(e.target.value);
                  if (c) setRecommendedGem(c.recommended_gem);
                }}
                className={FIELD_CLASS}
              >
                {courses.length > 0 ? (
                  courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                ) : (
                  <option value="general">General study</option>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-400">Topic</label>
              <input
                type="text"
                required
                placeholder="e.g., Taylor remainder conditions"
                value={stageName}
                onChange={(e) => setStageName(e.target.value)}
                className={FIELD_CLASS}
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

          <div>
            <label className="mb-1 block text-xs text-zinc-400">Quiz prompt</label>
            <textarea
              required
              rows={2}
              placeholder="What should the tutor ask you? e.g., Explain the remainder term without notes."
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className={FIELD_CLASS}
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-[#27272A] px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save review"}
            </button>
          </div>
        </form>
      ) : null}

      {coldReviews.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#27272A] p-5 text-center">
          <p className="text-sm font-medium text-zinc-200">Nothing scheduled this morning</p>
          <p className="mx-auto mt-1 max-w-lg text-xs text-zinc-400">
            Add a review to practice recalling what you know before you look anything up.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {coldReviews.map((card) => {
            const course = courseMap.get(card.course_id);
            const promptText =
              card.cold_review_prompt ??
              `COLD REVIEW (${course?.name ?? "Study"}): Recall key definitions, edge cases, and past mistakes for ${card.stage_name} without notes.`;
            const isCompleted = card.status === "COMPLETED";
            const tutorHref = `/tutor?taskId=${encodeURIComponent(card.id)}&gem=${encodeURIComponent(
              card.recommended_gem
            )}&mode=COLD_REVIEW&stage=${encodeURIComponent(card.stage_name)}&prompt=${encodeURIComponent(
              promptText
            )}`;

            return (
              <article
                key={card.id}
                className={`flex flex-col justify-between rounded-lg border border-[#27272A] bg-[#09090B] p-4 transition ${
                  isCompleted ? "opacity-60" : "hover:border-zinc-600"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: course?.color ?? "#71717A" }}
                      />
                      <span className="text-xs font-medium text-zinc-300">
                        {course?.name ?? "General"}
                      </span>
                    </div>
                    <span className="text-xs text-zinc-500">{card.recommended_gem}</span>
                  </div>

                  <div className="mt-2.5 flex items-start justify-between gap-2">
                    <h3
                      className={`text-sm font-semibold ${
                        isCompleted ? "text-zinc-400 line-through" : "text-white"
                      }`}
                    >
                      {card.stage_name}
                    </h3>
                    <button
                      type="button"
                      disabled={busyTaskId === card.id}
                      onClick={() => void onToggleStatus(card)}
                      className="shrink-0 text-zinc-400 transition hover:text-white disabled:opacity-50"
                      title={isCompleted ? "Mark as not done" : "Mark as done"}
                      aria-label={isCompleted ? "Mark as not done" : "Mark as done"}
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="h-4 w-4 text-zinc-100" />
                      ) : (
                        <Circle className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {/* Prompt preview */}
                  <div className="mt-3 rounded-md border border-[#27272A] bg-[#111114] p-2.5">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-xs text-zinc-500">Prompt</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(card.id, promptText)}
                        className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white"
                      >
                        {copiedId === card.id ? (
                          <>
                            <Check className="h-3 w-3 text-zinc-200" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>
                    <p className="line-clamp-3 break-words text-xs leading-relaxed text-zinc-300">
                      {promptText}
                    </p>
                  </div>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs tabular-nums text-zinc-500">
                    About {card.duration_mins} min
                  </span>
                  <Link
                    href={tutorHref}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white sm:w-auto sm:py-1.5"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    Start review
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
