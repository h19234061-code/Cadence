"use client";

import { useEffect, useState } from "react";
import { addWeaknessLogs } from "@/lib/firestore";
import { useGeminiKey } from "@/lib/geminiKey";
import { scheduleMissedReview } from "@/lib/missedReview";
import { recordDrill } from "../repository";
import { retrieveMaterials } from "../retrieval";
import { UNASSIGNED, type VaultFile } from "../types";
import { FIELD, pill } from "./QuickPaste";
import { RetryToast, type Failure } from "./RetryToast";
import { aiFetch } from "@/lib/apiClient";

interface Question { question: string; answer: string; topic?: string }
const SECONDS = 600;

/** Announcements and link lists aren't material to be examined on. */
const isDrillable = (f: VaultFile) =>
  f.sourceType !== "announcement" &&
  (!f.externalSourceId?.startsWith("classroom-material:") ||
    f.text.split("\n").filter((line) => !line.includes("http")).join(" ").length >= 200);

interface Props { uid: string; files: VaultFile[]; classId: string; topicSlug?: string; onClose: () => void }

export function ColdGateModal({ uid, files, classId, topicSlug, onClose }: Props) {
  const key = useGeminiKey();
  const mixed = topicSlug === undefined;
  const intent = mixed ? "practice_test" : "revision";
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [marks, setMarks] = useState<Record<number, boolean>>({});
  const [left, setLeft] = useState(SECONDS);
  const [submitted, setSubmitted] = useState(false);
  const [visuals, setVisuals] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const revealed = submitted || left === 0;
  const answered = (i: number) => Boolean(answers[i]?.trim());
  const [skipped, setSkipped] = useState<string[]>([]);
  const available = [...new Set(files.filter((f) => f.classId === classId).map((f) => f.topicSlug))];
  const included = files.filter((f) => isDrillable(f) && !skipped.includes(f.topicSlug));
  const source = retrieveMaterials(included, intent, { classId, topicSlug, submitted: revealed });
  const topics = [...new Set(source.files.map((f) => f.topicSlug))];
  // Each topic gets an equal share, so the server's size limit can't drop one.
  const material = topics
    .map((t) => `## ${t}\n${source.files.filter((f) => f.topicSlug === t).map((f) => f.text).join("\n").slice(0, Math.floor(19000 / topics.length))}`)
    .join("\n\n");
  const scoreFor = (topic: string) => {
    const asked = questions.flatMap((q, i) => (q.topic === topic ? [marks[i] === true] : []));
    return asked.length ? asked.filter(Boolean).length / asked.length : null;
  };

  useEffect(() => {
    if (!questions.length || revealed) return;
    const timer = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(timer);
  }, [questions.length, revealed]);

  const start = async (): Promise<void> => {
    setBusy(true);
    setFailure(null);
    try {
      const res = await aiFetch("/api/vault/drill", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gemini-key": key ?? "" },
        body: JSON.stringify({ material, mixed }),
        signal: AbortSignal.timeout(60_000),
      });
      const data = (await res.json()) as { questions?: Question[]; error?: string };
      if (!res.ok || !data.questions?.length) throw new Error(data.error ?? "No questions came back.");
      if (mixed && data.questions.some((q) => !topics.includes(q.topic ?? ""))) throw new Error("The questions came back without topics.");
      setQuestions(data.questions);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Request failed.";
      setFailure({ action: "Starting the drill", reason, retry: () => void start() });
    }
    setBusy(false);
  };

  const finish = async (): Promise<void> => {
    setBusy(true);
    const overall = Object.values(marks).filter(Boolean).length / questions.length;
    let result = await recordDrill(uid, mixed ? [] : source.files, overall, overall < 0.6);
    for (const topic of mixed ? topics : []) {
      const score = scoreFor(topic);
      if (score === null || !result.ok) continue;
      const inTopic = files.filter((f) => f.classId === classId && f.topicSlug === topic);
      result = await recordDrill(uid, inTopic, score, score < 1);
    }
    setBusy(false);
    if (result.ok) {
      const missed = mixed
        ? topics.filter((t) => (scoreFor(t) ?? 1) < 1)
        : overall < 0.6 && topicSlug ? [topicSlug] : [];
      for (const topic of missed) scheduleMissedReview(uid, classId, topic);
      // Keep the questions themselves, so the tutor and later reviews can retest them.
      const entries = questions
        .filter((_, i) => marks[i] !== true)
        .map((q) => ({
          concept: String(q.question).slice(0, 160),
          mistake_explanation: `Missed in a drill on ${q.topic ?? topicSlug}.`,
          memory_hook: `Answer: ${String(q.answer).slice(0, 300)}`,
        }));
      if (classId !== UNASSIGNED) {
        void addWeaknessLogs({ uid, courseId: classId, entries }).catch((err) => console.error(err));
      }
      return onClose();
    }
    setFailure({ action: "Saving your score", reason: result.error.message, retry: () => void finish() });
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Cold Gate" className="fixed inset-0 z-50 overflow-y-auto bg-[#09090B] p-4">
      <div className="mx-auto max-w-2xl space-y-3">
        <div className="flex justify-between">
          <h2 className="font-semibold">{mixed ? "Practice test" : `Cold Gate: ${topicSlug}`}</h2>
          <button type="button" onClick={() => { if (!questions.length || window.confirm("Discard this drill? Your score won't be saved.")) onClose(); }} className={pill(false)}>Close</button>
        </div>
        {source.notice && <p className="text-xs text-zinc-400">{source.notice}</p>}
        <RetryToast failure={failure} />
        {mixed && !questions.length && (
          <fieldset className="space-y-1 text-sm">
            <legend className="text-zinc-400">Topics to include (at least 2)</legend>
            {available.map((t) => (
              <label key={t} className="flex items-center gap-2">
                <input type="checkbox" checked={!skipped.includes(t)} onChange={(e) => setSkipped(e.target.checked ? skipped.filter((s) => s !== t) : [...skipped, t])} />
                {t}
              </label>
            ))}
          </fieldset>
        )}
        {!questions.length ? (
          <button type="button" disabled={busy || !source.files.length || (mixed && topics.length < 2)} onClick={() => void start()} className={pill(true)}>
            {busy ? "Writing questions…" : "Start 10-minute drill"}
          </button>
        ) : (
          <>
            <p role="timer" className="text-sm text-zinc-400">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</p>
            {questions.map((q, i) => (
              <div key={i} className="rounded-lg border border-[#27272A] bg-[#111114] p-3 text-sm">
                <p>{q.question}</p>
                <textarea aria-label={`Answer ${i + 1}`} readOnly={revealed} value={answers[i] ?? ""} onChange={(e) => setAnswers({ ...answers, [i]: e.target.value })} rows={3} className={`${FIELD} mt-2`} />
                {revealed && (
                  <div className="mt-2 space-y-2">
                    {mixed && <p className="text-xs text-zinc-500">Topic: {q.topic}</p>}
                    <p className="text-zinc-400">{q.answer}</p>
                    <button type="button" disabled={!answered(i)} onClick={() => setMarks({ ...marks, [i]: true })} className={`${pill(marks[i] === true)} disabled:opacity-40`}>Got it</button>{" "}
                    <button type="button" onClick={() => setMarks({ ...marks, [i]: false })} className={pill(marks[i] === false)}>Missed</button>
                  </div>
                )}
              </div>
            ))}
            {revealed && mixed && Object.keys(marks).length === questions.length && topics.map((t) => {
              const score = scoreFor(t);
              return score === null ? null : <p key={t} className="text-sm">{t}: {Math.round(score * 100)}%</p>;
            })}
            {revealed && source.rubrics.map((r) => (
              <details key={r.id} className="text-sm">
                <summary>Rubric: {r.title}</summary>
                <p className="whitespace-pre-wrap text-zinc-400">{r.text}</p>
              </details>
            ))}
            {!revealed ? (
              <>
                <p className="text-xs text-zinc-500">Answer every question to see the solutions. If you don&apos;t know one, say so and mark it Missed.</p>
                <button type="button" disabled={!questions.every((_, i) => answered(i))} onClick={() => setSubmitted(true)} className={`${pill(true)} disabled:opacity-40`}>Show answers</button>
              </>
            ) : (
              <button type="button" disabled={busy || Object.keys(marks).length < questions.length} onClick={() => void finish()} className={`${pill(true)} disabled:opacity-40`}>Save score</button>
            )}
            {revealed && source.hasUninspectedVisuals && (
              <button type="button" onClick={() => setVisuals(!visuals)} className={pill(visuals)}>Show Original Visual</button>
            )}
            {visuals && source.files.flatMap((f) => f.visualRefs.map((v) => (
              <p key={`${f.id}-${v.id}`} className="text-xs text-zinc-400">{f.title}, {v.pageNumber ? `page ${v.pageNumber}: ` : ""}{v.captionOrLabel}</p>
            )))}
          </>
        )}
      </div>
    </div>
  );
}
