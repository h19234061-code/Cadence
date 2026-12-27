"use client";

import { useEffect, useRef, useState } from "react";
import type { VaultFile } from "@/features/vault/types";
import { saveCard } from "@/lib/cardStore";
import { dueCards, reviewCard, type CardGrade, type StudyCard, type TopicMark } from "@/lib/cards";
import { relevantExcerpt } from "@/lib/excerpt";
import type { Session as Planned, Step } from "@/lib/session";

const INPUT = "w-full rounded-lg border border-[#27272A] bg-[#09090B] p-3 text-sm text-zinc-100";
const BUTTON = "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B] disabled:opacity-40";
const NOTES = "max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#09090B] p-3 text-sm text-zinc-200";
const TITLES: Record<Step, string> = {
  lesson: "Read your notes",
  recall: "Write what you remember",
  cards: "Cards",
  practice: "Practice",
  mixed: "Timed mixed practice",
  rate: "How well do you know it now?",
};
const PRACTICE = /worksheet|exercise|practice|problem|quiz|sheet|drill/i;

interface Saved {
  day: string;
  session: Planned;
  at: number;
  written: string;
}

/** Today's unfinished session, so a refresh or a dropped tab doesn't lose it. */
export function readSession(key: string, today: string): Saved | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) ?? "null") as Saved | null;
    return saved?.day === today ? saved : null;
  } catch {
    return null;
  }
}

interface Props {
  storageKey: string;
  uid: string;
  today: string;
  session: Planned;
  topic: string;
  files: VaultFile[];
  /** Cards of this topic, and of the whole test. */
  topicCards: StudyCard[];
  testCards: StudyCard[];
  onChanged: (changed: StudyCard[]) => void;
  onRate: (mark: TopicMark) => void;
  onClose: () => void;
}

function Countdown({ minutes }: { minutes: number }) {
  const [left, setLeft] = useState(minutes * 60);
  useEffect(() => {
    const end = Date.now() + minutes * 60_000;
    const timer = setInterval(() => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [minutes]);
  return <span className="tabular-nums">{left === 0 ? "Time’s up" : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</span>;
}

export default function Session({ storageKey, uid, today, session, topic, files, topicCards, testCards, onChanged, onRate, onClose }: Props) {
  const [start] = useState(() => readSession(storageKey, today));
  const [at, setAt] = useState(start?.at ?? 0);
  const [written, setWritten] = useState(start?.written ?? "");
  const saving = useRef(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify({ day: today, session, at, written }));
    } catch {
      // Storage is blocked: the session still works, it just can't be resumed.
    }
  }, [storageKey, today, session, at, written]);
  const [compare, setCompare] = useState(false);
  const [queue, setQueue] = useState<StudyCard[] | null>(null);
  const [shown, setShown] = useState(false);
  const [message, setMessage] = useState("");
  const { step, minutes } = session.steps[at];

  const notes = relevantExcerpt(files.map((f) => `${f.title}\n${f.text}`).join("\n\n"), [topic], 6000) || "No notes found for this topic.";
  const sheets = files.filter((f) => PRACTICE.test(f.title));

  /** Due cards first, then the rest, weak ones leading. */
  const pick = (cards: StudyCard[], count: number) => {
    const due = dueCards(cards, today, count);
    const rest = cards.filter((c) => !due.some((d) => d.id === c.id)).sort((a, b) => a.due.localeCompare(b.due));
    return [...due, ...rest].slice(0, count);
  };
  const cardStep = step === "cards" || step === "mixed";
  const list = cardStep ? (queue ?? pick(step === "mixed" ? testCards : topicCards, step === "mixed" ? 30 : 10)) : [];
  const card = list[0];

  const next = () => {
    setQueue(null);
    setShown(false);
    setWritten("");
    setAt((n) => n + 1);
  };

  const grade = async (value: CardGrade) => {
    if (saving.current) return;
    saving.current = true;
    const reviewed = reviewCard(card, value, today);
    try {
      await saveCard(uid, reviewed);
    } catch {
      return setMessage("That mark couldn't be saved. Check your connection and tap it again.");
    } finally {
      saving.current = false;
    }
    setMessage("");
    onChanged([reviewed]);
    setShown(false);
    setWritten("");
    setQueue(value === "MISSED" ? [...list.slice(1), reviewed] : list.slice(1));
  };

  return (
    <div className="space-y-3 rounded-xl border border-[#27272A] bg-[#111114] p-4">
      <p className="flex justify-between text-xs text-zinc-400">
        <span>Step {at + 1} of {session.steps.length} · {topic}</span>
        {step === "mixed" ? <Countdown key={at} minutes={minutes} /> : <span>about {minutes} min</span>}
      </p>
      <h2 className="text-base text-white">{TITLES[step]}</h2>
      {message && <p role="status" className="text-xs text-amber-200">{message}</p>}

      {step === "lesson" && <div className={NOTES}>{notes}</div>}

      {step === "recall" && (
        <>
          <textarea className={INPUT} rows={7} value={written} onChange={(e) => setWritten(e.target.value)} placeholder="Notes are hidden. Write everything you can." />
          {compare ? (
            <>
              <p className="text-xs text-zinc-400">Compare, and note what you missed.</p>
              <div className={NOTES}>{notes}</div>
            </>
          ) : (
            <button className={BUTTON} disabled={!written.trim()} onClick={() => setCompare(true)}>Show my notes</button>
          )}
        </>
      )}

      {cardStep &&
        (card ? (
          <>
            <p className="text-xs text-zinc-400">{list.length} left</p>
            <p className="text-sm text-white">{card.question}</p>
            <textarea className={INPUT} rows={3} value={written} onChange={(e) => setWritten(e.target.value)} placeholder="Answer from memory" />
            {shown ? (
              <>
                <p className={NOTES}>{card.answer}</p>
                <div className="flex gap-2">
                  <button className={BUTTON} onClick={() => void grade("GOT")}>Got it</button>
                  <button className={BUTTON} onClick={() => void grade("PARTLY")}>Partly</button>
                  <button className={BUTTON} onClick={() => void grade("MISSED")}>Missed</button>
                </div>
              </>
            ) : (
              <button className={BUTTON} disabled={!written.trim()} onClick={() => setShown(true)}>Show key points</button>
            )}
          </>
        ) : (
          <p className="text-sm text-zinc-300">No cards left here.</p>
        ))}

      {step === "practice" &&
        (sheets.length > 0 ? (
          <>
            <p className="text-sm text-zinc-300">Solve these on paper, then check them against the solved worksheet.</p>
            {sheets.map((f) => (
              <details key={f.id}>
                <summary className="text-sm text-white">{f.title}</summary>
                <div className={NOTES}>{f.text}</div>
              </details>
            ))}
          </>
        ) : (
          <p className="text-sm text-zinc-300">No worksheet found. Explain this topic out loud with one example, then check your notes.</p>
        ))}

      {step === "rate" && (
        <div className="flex gap-2">
          <button className={BUTTON} onClick={() => onRate("RED")}>🔴 Not yet</button>
          <button className={BUTTON} onClick={() => onRate("YELLOW")}>🟡 Partly</button>
          <button className={BUTTON} onClick={() => onRate("GREEN")}>🟢 Well</button>
        </div>
      )}

      <div className="flex justify-between">
        <button className={BUTTON} onClick={onClose}>Stop</button>
        {step !== "rate" && <button className={BUTTON} onClick={() => { setCompare(false); next(); }}>Next step</button>}
      </div>
    </div>
  );
}
