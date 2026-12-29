"use client";

import { useState } from "react";
import { deleteCard } from "@/lib/cardStore";
import type { StudyCard } from "@/lib/cards";
import { cardsToCheck, mockDates, notReady, toRepair, type ReadyState } from "@/lib/ready";
import type { MockResult } from "@/lib/testPlan";

const BUTTON = "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B] disabled:opacity-40";
const BOX = "space-y-2 rounded-xl border border-[#27272A] bg-[#111114] p-4";
const INPUT = "w-16 rounded-lg border border-[#27272A] bg-[#09090B] p-2 text-xs text-zinc-100";

export interface ReadyFile {
  id: string;
  title: string;
  worksheet: boolean;
  /** The original in Google Drive, when it came from Classroom. */
  url?: string;
}

interface Props {
  uid: string;
  today: string;
  testDay: string;
  topics: Array<{ id: string; name: string; cards: StudyCard[]; files: ReadyFile[] }>;
  mocks: MockResult[];
  state: ReadyState;
  onSave: (change: ReadyState) => void;
  onAsked: (card: StudyCard) => void;
  onDeleted: (id: string) => void;
}

const FileName = ({ file }: { file: ReadyFile }) =>
  file.url ? (
    <a className="underline" href={file.url} target="_blank" rel="noreferrer">{file.title}</a>
  ) : (
    <span>{file.title}</span>
  );

function Worksheet({ file, mark, today, onSave }: { file: ReadyFile; mark?: { score: number; outOf: number }; today: string; onSave: Props["onSave"] }) {
  const [score, setScore] = useState("");
  const [outOf, setOutOf] = useState("");
  const valid = score !== "" && Number(outOf) > 0 && Number(score) >= 0 && Number(score) <= Number(outOf);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
      <span className="w-full break-words"><FileName file={file} />{mark ? `: ${mark.score}/${mark.outOf}` : ""}</span>
      <input aria-label={`Your score for ${file.title}`} className={INPUT} inputMode="decimal" placeholder="Score" value={score} onChange={(e) => setScore(e.target.value)} />
      <input aria-label={`Total for ${file.title}`} className={INPUT} inputMode="decimal" placeholder="Out of" value={outOf} onChange={(e) => setOutOf(e.target.value)} />
      <button
        className={BUTTON}
        disabled={!valid}
        onClick={() => {
          onSave({ sheets: { [file.id]: { score: Number(score), outOf: Number(outOf), day: today } } });
          setScore("");
          setOutOf("");
        }}
      >
        Save mark
      </button>
    </div>
  );
}

export default function ReadyCheck({ uid, today, testDay, topics, mocks, state, onSave, onAsked, onDeleted }: Props) {
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const rows = topics.map((t) => ({
    ...t,
    why: notReady(t, t.cards, t.files.filter((f) => f.worksheet).map((f) => f.id), mocks, state),
  }));
  const ask = topics.flatMap((t) => t.cards).filter((c) => (c.misses ?? 0) >= 2);

  const drop = async (topicId: string, card: StudyCard) => {
    if (confirm !== card.id) return setConfirm(card.id);
    setError("");
    try {
      await deleteCard(uid, card.id);
      onDeleted(card.id);
      onSave({ wrong: { [topicId]: (state.wrong?.[topicId] ?? 0) + 1 } });
    } catch {
      setError("The card couldn't be removed. Check your connection.");
    }
  };

  return (
    <details className={BOX}>
      <summary className="text-sm text-white">
        Ready check: {rows.filter((r) => r.why.length === 0).length} of {rows.length} topics ready
      </summary>
      <p className="text-xs text-zinc-400">This shows what you have covered. It doesn’t promise a grade.</p>
      {mockDates(testDay, mocks).map((m, i) => (
        <p key={m.day} className={`text-xs ${!m.done && m.day <= today ? "text-amber-200" : "text-zinc-400"}`}>
          Mock {i + 1} on {m.day}: {m.done ? "done" : m.day <= today ? "due now, use Mock exam above" : "not yet"}
        </p>
      ))}
      {error && <p role="alert" className="text-xs text-amber-200">{error}</p>}
      {rows.map((topic) => {
        const { left, next } = cardsToCheck(topic.id, topic.cards, state);
        const missed = toRepair(topic, topic.cards, mocks, state);
        return (
          <details key={topic.id} className="space-y-2 border-t border-[#27272A] pt-2">
            <summary className="text-xs text-zinc-200">
              {topic.name}: {topic.why.length ? `Not ready (${topic.why.join(", ")})` : "Ready"}
            </summary>
            {missed.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs text-amber-200">Repair: you lost marks on these. Reread the source, cover the answer, redo it on paper.</p>
                {missed.map((c) => (
                  <details key={c.id} className="text-xs text-zinc-300">
                    <summary>{c.question}</summary>
                    <p className="whitespace-pre-wrap">{c.answer}</p>
                    {c.source && <p className="text-zinc-400">“{c.source}”</p>}
                    {topic.files.filter((f) => f.id === c.source_id).map((f) => <FileName key={f.id} file={f} />)}
                  </details>
                ))}
                <button className={BUTTON} onClick={() => onSave({ repaired: { [topic.id]: mocks.length } })}>I’ve redone these</button>
              </div>
            )}
            {left > 0 && next && (
              <div className="space-y-1">
                <p className="text-xs text-zinc-400">Check against your file ({left} left). Is this card right?</p>
                <p className="text-sm text-white">{next.question}</p>
                <p className="whitespace-pre-wrap text-sm text-zinc-300">{next.answer}</p>
                <p className="text-xs text-zinc-400">
                  {next.source ? `“${next.source}” ` : "No source line. "}
                  {topic.files.filter((f) => f.id === next.source_id).map((f) => <FileName key={f.id} file={f} />)}
                </p>
                <div className="flex gap-2">
                  <button className={BUTTON} onClick={() => onSave({ right: { [next.id]: true } })}>Right</button>
                  <button className={BUTTON} onClick={() => void drop(topic.id, next)}>
                    {confirm === next.id ? "Tap again to delete it" : "Wrong"}
                  </button>
                </div>
              </div>
            )}
            {topic.files.some((f) => f.worksheet) && (
              <p className="text-xs text-zinc-400">Solve each worksheet on paper from blank, mark it strictly, then enter your mark.</p>
            )}
            {topic.files.filter((f) => f.worksheet).map((f) => (
              <Worksheet key={f.id} file={f} mark={state.sheets?.[f.id]} today={today} onSave={onSave} />
            ))}
            <p className="text-xs text-zinc-400">
              Redraw the diagrams from memory, then compare:{" "}
              {topic.files.filter((f) => !f.worksheet).map((f) => <span key={f.id} className="mr-2"><FileName file={f} /></span>)}
            </p>
            {state.drawn?.[topic.id] ? (
              <p className="text-xs text-zinc-300">Diagrams done on {state.drawn[topic.id]}.</p>
            ) : (
              <button className={BUTTON} onClick={() => onSave({ drawn: { [topic.id]: today } })}>Done, or there are none</button>
            )}
          </details>
        );
      })}
      {ask.length > 0 && <p className="text-xs text-amber-200">Ask your teacher (missed twice or more):</p>}
      {ask.map((c) => (
        <div key={c.id} className="flex items-center gap-2 text-xs text-zinc-300">
          <span className="min-w-0 flex-1">{c.question}</span>
          <button className={BUTTON} onClick={() => onAsked(c)}>Asked</button>
        </div>
      ))}
    </details>
  );
}
