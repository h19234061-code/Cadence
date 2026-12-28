"use client";

import { useEffect, useState } from "react";
import { saveCard } from "@/lib/cardStore";
import { reviewCard, type CardGrade, type StudyCard } from "@/lib/cards";
import type { MockResult } from "@/lib/testPlan";

const BUTTON = "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B] disabled:opacity-40";
const BOX = "space-y-2 rounded-xl border border-[#27272A] bg-[#111114] p-4";
const SIZE = 20;
const POINTS: Record<CardGrade, number> = { GOT: 1, PARTLY: 0.5, MISSED: 0 };
const LABELS: Record<CardGrade, string> = { GOT: "Got it", PARTLY: "Partly", MISSED: "Missed" };

export interface MockTopic {
  id: string;
  name: string;
  cards: StudyCard[];
}

/** Takes from each topic in turn, worksheet and past-paper questions first. */
export function pickPaper(topics: MockTopic[], sheetIds: Set<string>, size = SIZE, random = Math.random) {
  const queues = topics.map((t) =>
    t.cards
      .map((card) => ({ card, order: (sheetIds.has(card.source_id ?? "") ? 0 : 1) + random() }))
      .sort((a, b) => a.order - b.order)
      .map((x) => x.card)
  );
  const paper: StudyCard[] = [];
  for (let i = 0; paper.length < size && queues.some((q) => q[i]); i++) {
    for (const queue of queues) if (queue[i] && paper.length < size) paper.push(queue[i]);
  }
  return paper;
}

interface Draft {
  ids: string[];
  answers: string[];
  end: number;
  finished: boolean;
}

interface Props {
  uid: string;
  storageKey: string;
  today: string;
  testDay: string;
  topics: MockTopic[];
  sheetIds: Set<string>;
  history: MockResult[];
  onResult: (result: MockResult) => void;
  onChanged: (changed: StudyCard[]) => void;
}

export default function MockExam({ uid, storageKey, today, testDay, topics, sheetIds, history, onResult, onChanged }: Props) {
  const [draft, setDraft] = useState<Draft | null>(() => {
    try {
      return JSON.parse(window.localStorage.getItem(storageKey) ?? "null") as Draft | null;
    } catch {
      return null;
    }
  });
  const [grades, setGrades] = useState<Record<string, CardGrade>>({});
  const [left, setLeft] = useState(0);
  const [message, setMessage] = useState("");

  const keep = (next: Draft | null) => {
    setDraft(next);
    try {
      if (next) window.localStorage.setItem(storageKey, JSON.stringify(next));
      else window.localStorage.removeItem(storageKey);
    } catch {
      // Storage is blocked: a refresh would lose this paper.
    }
  };

  const end = draft && !draft.finished ? draft.end : 0;
  useEffect(() => {
    if (!end) return;
    const tick = () => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [end]);

  const all = topics.flatMap((t) => t.cards);
  const paper = draft ? draft.ids.map((id) => all.find((c) => c.id === id)).filter((c): c is StudyCard => Boolean(c)) : [];

  const start = () => {
    const ids = pickPaper(topics, sheetIds).map((c) => c.id);
    setGrades({});
    setMessage("");
    keep({ ids, answers: ids.map(() => ""), end: Date.now() + ids.length * 90_000, finished: false });
  };

  const submit = () => {
    const score = paper.reduce((sum, c) => sum + POINTS[grades[c.id]], 0);
    const byTopic = topics.flatMap((t) => {
      const mine = paper.filter((c) => t.cards.some((x) => x.id === c.id));
      return mine.length ? [{ name: t.name, score: mine.reduce((sum, c) => sum + POINTS[grades[c.id]], 0), total: mine.length }] : [];
    });
    const reviewed = paper.map((c) => reviewCard(c, grades[c.id], today, testDay));
    onChanged(reviewed);
    Promise.all(reviewed.map((c) => saveCard(uid, c))).catch(() => setMessage("Some marks couldn't be saved. Check your connection."));
    onResult({ day: today, score, total: paper.length, byTopic });
    keep(null);
  };

  const last = history[history.length - 1];

  return (
    <details className={BOX} open={Boolean(draft) || undefined}>
      <summary className="text-sm text-white">
        Mock exam{last ? `: last score ${Math.round((100 * last.score) / last.total)}%` : ""}
      </summary>
      {message && <p role="status" className="text-xs text-amber-200">{message}</p>}
      {!draft || paper.length === 0 ? (
        <>
          <p className="text-xs text-zinc-400">
            {all.length ? `${Math.min(SIZE, all.length)} questions from every topic, 90 seconds each. Answer all, then mark.` : "Make some cards first."}
          </p>
          <button className={BUTTON} disabled={all.length === 0} onClick={start}>Start mock exam</button>
          {history.map((m, i) => (
            <p key={i} className="text-xs text-zinc-400">
              {m.day}: {m.score}/{m.total}. {m.byTopic.map((t) => `${t.name} ${t.score}/${t.total}`).join("; ")}
            </p>
          ))}
        </>
      ) : (
        <>
          <p className="text-xs tabular-nums text-zinc-400">
            {draft.finished
              ? "Mark each answer honestly."
              : left === 0
                ? "Time’s up. Finish now."
                : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`}
          </p>
          {paper.map((card, i) => (
            <div key={card.id} className="space-y-1">
              <p className="text-sm text-white">{i + 1}. {card.question}</p>
              <textarea
                aria-label={`Answer ${i + 1}`}
                className="w-full rounded-lg border border-[#27272A] bg-[#09090B] p-2 text-sm text-zinc-100"
                rows={2}
                readOnly={draft.finished}
                value={draft.answers[draft.ids.indexOf(card.id)]}
                onChange={(e) => keep({ ...draft, answers: draft.answers.map((a, j) => (j === draft.ids.indexOf(card.id) ? e.target.value : a)) })}
              />
              {draft.finished && (
                <>
                  <p className="whitespace-pre-wrap text-sm text-zinc-300">{card.answer}</p>
                  <p className="text-xs text-zinc-400">{card.source ? `In your file: “${card.source}”` : "Not checked against your file."}</p>
                  <div className="flex gap-2">
                    {(["GOT", "PARTLY", "MISSED"] as const).map((g) => (
                      <button
                        key={g}
                        aria-pressed={grades[card.id] === g}
                        className={`${BUTTON} ${grades[card.id] === g ? "bg-[#27272A]" : ""}`}
                        onClick={() => setGrades({ ...grades, [card.id]: g })}
                      >
                        {LABELS[g]}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          ))}
          <div className="flex justify-between">
            <button className={BUTTON} onClick={() => keep(null)}>Throw away</button>
            {draft.finished ? (
              <button className={BUTTON} disabled={paper.some((c) => !grades[c.id])} onClick={submit}>Save score</button>
            ) : (
              <button className={BUTTON} onClick={() => keep({ ...draft, finished: true })}>Finish and mark</button>
            )}
          </div>
        </>
      )}
    </details>
  );
}
