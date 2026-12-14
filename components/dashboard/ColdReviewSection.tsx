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

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
            <Brain className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-white">Morning Cold Review</h2>
            <p className="text-xs text-zinc-400">
              Standalone active recall from memory first — one click launches the prompt in the 6-Gem Tutor.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[11px] text-cyan-300">
            {coldReviews.filter((c) => c.status === "PENDING").length} Active
          </span>
          <button
            type="button"
            onClick={() => setShowForm((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
          >
            <Plus className="h-3.5 w-3.5 text-cyan-300" />
            Add Cold Review
          </button>
        </div>
      </div>

      {showForm ? (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="mb-4 space-y-3 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.04] p-4"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Course
              </label>
              <select
                value={effectiveCourseId}
                onChange={(e) => {
                  setCourseId(e.target.value);
                  const c = courseMap.get(e.target.value);
                  if (c) setRecommendedGem(c.recommended_gem);
                }}
                className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-cyan-500/50"
              >
                {courses.length > 0 ? (
                  courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                ) : (
                  <option value="general">General Study</option>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Cold Review Title
              </label>
              <input
                type="text"
                required
                placeholder="e.g., Taylor Remainder Conditions"
                value={stageName}
                onChange={(e) => setStageName(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/50"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Gem Tutor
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

          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">
              Exact Cold Recall Prompt
            </label>
            <textarea
              required
              rows={2}
              placeholder="Write the exact recall prompt to launch in the Gem Tutor..."
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#07090e] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/50"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save Cold Review"}
            </button>
          </div>
        </form>
      ) : null}

      {coldReviews.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.015] p-5 text-center">
          <p className="text-sm font-medium text-zinc-200">
            No Morning Cold Review cards scheduled for today
          </p>
          <p className="mx-auto mt-1 max-w-lg text-xs text-zinc-400">
            Add a Cold Review card above or load the sample study week to practice zero-hint morning retrieval.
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
                className={`flex flex-col justify-between rounded-xl border p-4 transition ${
                  isCompleted
                    ? "border-emerald-500/25 bg-emerald-500/[0.04]"
                    : "border-cyan-500/25 bg-[#090e17] hover:border-cyan-400/40"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: course?.color ?? "#22d3ee" }}
                      />
                      <span className="text-xs font-medium text-zinc-300">
                        {course?.name ?? "General"}
                      </span>
                    </div>
                    <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                      {card.recommended_gem}
                    </span>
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
                      className="shrink-0 text-zinc-400 transition hover:text-emerald-300 disabled:opacity-50"
                      title={isCompleted ? "Mark pending" : "Mark completed"}
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <Circle className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {/* Copy-paste Cold Recall Prompt preview */}
                  <div className="mt-3 rounded-lg border border-white/[0.07] bg-black/35 p-2.5">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-cyan-300/80">
                        Cold Recall Prompt
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(card.id, promptText)}
                        className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-white"
                      >
                        {copiedId === card.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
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
                    <p className="line-clamp-3 break-words font-mono text-[11px] leading-relaxed text-zinc-300">
                      {promptText}
                    </p>
                  </div>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-zinc-500">
                    ~{card.duration_mins} mins
                  </span>
                  <Link
                    href={tutorHref}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 sm:w-auto sm:py-1.5"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    Start Cold Review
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
