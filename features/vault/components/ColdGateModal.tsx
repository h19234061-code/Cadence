"use client";

import { useCallback, useEffect, useState } from "react";
import { useGeminiKey } from "@/lib/geminiKey";
import { recordDrill } from "../repository";
import { retrieveMaterials } from "../retrieval";
import type { VaultFile } from "../types";
import { FIELD, pill } from "./QuickPaste";
import { RetryToast, type Failure } from "./RetryToast";

interface Question { question: string; answer: string }
const SECONDS = 600;

interface Props { uid: string; files: VaultFile[]; classId: string; topicSlug: string; onClose: () => void }

export function ColdGateModal({ uid, files, classId, topicSlug, onClose }: Props) {
  const key = useGeminiKey();
  const source = retrieveMaterials(files, "revision", { classId, topicSlug });
  const [questions, setQuestions] = useState<Question[]>([]);
  const [marks, setMarks] = useState<Record<number, boolean>>({});
  const [left, setLeft] = useState(SECONDS);
  const [submitted, setSubmitted] = useState(false);
  const [visuals, setVisuals] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const revealed = submitted || left === 0;

  useEffect(() => {
    if (!questions.length || revealed) return;
    const timer = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(timer);
  }, [questions.length, revealed]);

  const start = useCallback(async function run(): Promise<void> {
    setBusy(true);
    setFailure(null);
    try {
      const res = await fetch("/api/vault/drill", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gemini-key": key ?? "" },
        body: JSON.stringify({ material: source.files.map((f) => f.text).join("\n\n") }),
        signal: AbortSignal.timeout(60_000),
      });
      const data = (await res.json()) as { questions?: Question[]; error?: string };
      if (!res.ok || !data.questions?.length) throw new Error(data.error ?? "No questions came back.");
      setQuestions(data.questions);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Request failed.";
      setFailure({ action: "Starting the drill", reason, retry: () => void run() });
    }
    setBusy(false);
  }, [key, source.files]);

  const finish = async (): Promise<void> => {
    setBusy(true);
    const score = Object.values(marks).filter(Boolean).length / questions.length;
    const result = await recordDrill(uid, source.files, score);
    setBusy(false);
    if (result.ok) return onClose();
    setFailure({ action: "Saving your score", reason: result.error.message, retry: () => void finish() });
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Cold Gate" className="fixed inset-0 z-50 overflow-y-auto bg-[#09090B] p-4">
      <div className="mx-auto max-w-2xl space-y-3">
        <div className="flex justify-between">
          <h2 className="font-semibold">Cold Gate: {topicSlug}</h2>
          <button type="button" onClick={onClose} className={pill(false)}>Close</button>
        </div>
        {source.notice && <p className="text-xs text-zinc-400">{source.notice}</p>}
        <RetryToast failure={failure} />
        {!questions.length ? (
          <button type="button" disabled={busy || !source.files.length} onClick={() => void start()} className={pill(true)}>
            {busy ? "Writing questions…" : "Start 10-minute drill"}
          </button>
        ) : (
          <>
            <p role="timer" className="text-sm text-zinc-400">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</p>
            {questions.map((q, i) => (
              <div key={i} className="rounded-lg border border-[#27272A] bg-[#111114] p-3 text-sm">
                <p>{q.question}</p>
                <textarea aria-label={`Answer ${i + 1}`} readOnly={revealed} rows={3} className={`${FIELD} mt-2`} />
                {revealed && (
                  <div className="mt-2 space-y-2">
                    <p className="text-zinc-400">{q.answer}</p>
                    <button type="button" onClick={() => setMarks({ ...marks, [i]: true })} className={pill(marks[i] === true)}>Got it</button>{" "}
                    <button type="button" onClick={() => setMarks({ ...marks, [i]: false })} className={pill(marks[i] === false)}>Missed</button>
                  </div>
                )}
              </div>
            ))}
            {!revealed ? (
              <button type="button" onClick={() => setSubmitted(true)} className={pill(true)}>Show answers</button>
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
