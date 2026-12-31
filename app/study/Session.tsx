"use client";

import { useEffect, useState } from "react";
import type { VaultFile } from "@/features/vault/types";
import { deleteCard, saveCard } from "@/lib/cardStore";
import { dueCards, reviewCard, type CardGrade, type StudyCard, type TopicMark } from "@/lib/cards";
import { readGeminiKey } from "@/lib/geminiKey";
import { EXAM_DRILL, GUIDES } from "@/lib/subjects";
import { isWorksheet, readingNotes, type Session as Planned, type Step } from "@/lib/session";
import { aiFetch } from "@/lib/apiClient";

const INPUT = "w-full rounded-lg border border-[#27272A] bg-[#09090B] p-3 text-sm text-zinc-100";
const BUTTON = "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B] disabled:opacity-40";
const NOTES = "max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#09090B] p-3 text-sm text-zinc-200";
const TITLES: Record<Step, string> = {
  lesson: "Read your notes",
  recall: "Write what you remember",
  cards: "Cards",
  practice: "Practice",
  mixed: "Timed mixed practice",
  review: "Warm up: earlier topics",
  rate: "How well do you know it now?",
};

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
  testDay?: string;
  session: Planned;
  topic: string;
  files: VaultFile[];
  /** Cards of this topic, and of the whole test. */
  topicCards: StudyCard[];
  testCards: StudyCard[];
  /** Cards of topics you studied before this one. */
  reviewCards?: StudyCard[];
  onChanged: (changed: StudyCard[]) => void;
  onDeleted: (id: string) => void;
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

export default function Session({ storageKey, uid, today, testDay, session, topic, files, topicCards, testCards, reviewCards = [], onChanged, onDeleted, onRate, onClose }: Props) {
  const [start] = useState(() => readSession(storageKey, today));
  const [at, setAt] = useState(start?.at ?? 0);
  const [written, setWritten] = useState(start?.written ?? "");
  const [edit, setEdit] = useState<{ question: string; answer: string } | null>(null);
  const [sure, setSure] = useState("");
  /** What the AI said about one card's answer. */
  const [verdict, setVerdict] = useState<{ id: string; text: string } | null>(null);
  // The session key includes the test: topic ids like "t0" repeat between tests.
  const readKey = `cadence_read_${storageKey}_${session.topicId}`;
  const [page, setPage] = useState(() => {
    try {
      return Number(window.localStorage.getItem(readKey)) || 0;
    } catch {
      return 0;
    }
  });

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

  const how = GUIDES[session.kind ?? "general"].how;
  const drill = session.final && step === "practice" ? EXAM_DRILL[session.kind ?? "general"] : undefined;
  const hint = drill ?? (step === "mixed" || step === "review" || step === "rate" ? undefined : how[step]);
  const sheets = files.filter(isWorksheet);
  const { notes, pages } = readingNotes(files);
  const part = Math.min(page, pages.length - 1);
  const turn = (to: number) => {
    setPage(to);
    try {
      window.localStorage.setItem(readKey, String(to));
    } catch {
      // Storage is blocked: next time starts at the first part.
    }
  };
  // Practice asks the worksheet cards one at a time. The rest are for the Cards step.
  // Exam practice draws on every topic's worksheets.
  const fromSheets = (drill ? testCards : topicCards).filter((c) => sheets.some((f) => f.id === c.source_id));
  const fromNotes = topicCards.filter((c) => !fromSheets.includes(c));

  /** Due cards first, then the rest, weak ones leading. */
  const pick = (cards: StudyCard[], count: number) => {
    const due = dueCards(cards, today, count);
    const rest = cards.filter((c) => !due.some((d) => d.id === c.id)).sort((a, b) => a.due.localeCompare(b.due));
    return [...due, ...rest].slice(0, count);
  };
  const practiceCards = step === "practice" && fromSheets.length > 0;
  const cardStep = step === "cards" || step === "mixed" || step === "review" || practiceCards;
  const pool = step === "mixed" ? testCards : step === "review" ? reviewCards : practiceCards ? fromSheets : fromNotes.length > 0 ? fromNotes : topicCards;
  const list = cardStep ? (queue ?? pick(pool, step === "mixed" ? 30 : step === "review" ? 8 : 10)) : [];
  const card = list[0];
  // Mixed practice can ask a card from another topic, whose files aren't loaded here.
  const source = files.find((f) => f.id === card?.source_id);

  const next = () => {
    setEdit(null);
    setQueue(null);
    setShown(false);
    setWritten("");
    setAt((n) => n + 1);
  };

  // The next card shows at once. Waiting for the server would stall every card on bad Wi-Fi.
  const grade = (value: CardGrade) => {
    const reviewed = reviewCard(card, value, today, testDay);
    setMessage("");
    setVerdict(null);
    onChanged([reviewed]);
    setEdit(null);
    setShown(false);
    setWritten("");
    setQueue(value === "MISSED" ? [...list.slice(1), reviewed] : list.slice(1));
    saveCard(uid, reviewed).catch(() => setMessage("A mark couldn't be saved. Check your connection."));
  };

  const check = async () => {
    const id = card.id;
    setVerdict({ id, text: "Checking…" });
    try {
      const res = await aiFetch("/api/cards", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gemini-key": readGeminiKey() },
        body: JSON.stringify({ action: "check", question: card.question, answer: card.answer, typed: written }),
        signal: AbortSignal.timeout(65_000),
      });
      const data = (await res.json()) as { grade?: CardGrade | null; feedback?: string; error?: string };
      if (!res.ok) throw new Error(data.error);
      const label = data.grade ? { GOT: "Got it", PARTLY: "Partly", MISSED: "Missed" }[data.grade] : "";
      setVerdict({ id, text: [label, data.feedback].filter(Boolean).join(": ") });
    } catch (err) {
      // Says why: signed out, not invited, or over the limit.
      const why = err instanceof Error && err.message ? `${err.message} ` : "";
      setVerdict({ id, text: `${why}The AI couldn't check it. Mark it yourself.` });
    }
  };

  const saveEdit = () => {
    const next = { ...card, question: edit!.question.trim(), answer: edit!.answer.trim() };
    setEdit(null);
    onChanged([next]);
    setQueue([next, ...list.slice(1)]);
    saveCard(uid, next).catch(() => setMessage("That edit couldn't be saved. Check your connection."));
  };

  const remove = () => {
    if (sure !== card.id) return setSure(card.id);
    onDeleted(card.id);
    setQueue(list.filter((c) => c.id !== card.id));
    setShown(false);
    setWritten("");
    setEdit(null);
    deleteCard(uid, card.id).catch(() => setMessage("That card couldn't be deleted. Check your connection."));
  };

  return (
    <div className="space-y-3 rounded-xl border border-[#27272A] bg-[#111114] p-4">
      <p className="flex justify-between text-xs text-zinc-400">
        <span>Step {at + 1} of {session.steps.length} · {topic}</span>
        {step === "mixed" || drill ? <Countdown key={at} minutes={minutes} /> : <span>about {minutes} min</span>}
      </p>
      <h2 className="text-base text-white">{TITLES[step]}</h2>
      {hint && <p className="text-sm text-zinc-300">{hint}</p>}
      {message && <p role="status" className="text-xs text-amber-200">{message}</p>}

      {step === "lesson" && (
        <>
          <div key={part} className={NOTES}>{pages[part]}</div>
          {pages.length > 1 && (
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <button className={BUTTON} disabled={part === 0} onClick={() => turn(part - 1)}>Previous part</button>
              <span>Part {part + 1} of {pages.length}</span>
              <button className={BUTTON} disabled={part === pages.length - 1} onClick={() => turn(part + 1)}>Next part</button>
            </div>
          )}
        </>
      )}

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
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <span className="min-w-0 flex-1 truncate">{source ? `From: ${source.title}` : ""}</span>
              {shown && (
                <button className={BUTTON} onClick={() => setEdit(edit ? null : { question: card.question, answer: card.answer })}>
                  {edit ? "Cancel edit" : "Edit card"}
                </button>
              )}
              <button className={BUTTON} onClick={remove}>{sure === card.id ? "Tap again to delete" : "Delete card"}</button>
            </div>
            {edit && (
              <>
                <input aria-label="Question" className={INPUT} value={edit.question} onChange={(e) => setEdit({ ...edit, question: e.target.value })} />
                <textarea aria-label="Key points" className={INPUT} rows={3} value={edit.answer} onChange={(e) => setEdit({ ...edit, answer: e.target.value })} />
                <button className={BUTTON} disabled={!edit.question.trim() || !edit.answer.trim()} onClick={saveEdit}>Save card</button>
              </>
            )}
            <textarea
              className={INPUT}
              rows={3}
              value={written}
              placeholder="Answer from memory"
              onChange={(e) => {
                // Holds this card in place while cards are still being made in the background.
                if (!queue) setQueue(list);
                setWritten(e.target.value);
              }}
            />
            {shown ? (
              <>
                <p className={NOTES}>{card.answer}</p>
                <p className="text-xs text-zinc-400">
                  {card.source ? `In your file: “${card.source}”` : "Not checked against your file."}
                </p>
                <div className="flex gap-2">
                  <button className={BUTTON} onClick={() => grade("GOT")}>Got it</button>
                  <button className={BUTTON} onClick={() => grade("PARTLY")}>Partly</button>
                  <button className={BUTTON} onClick={() => grade("MISSED")}>Missed</button>
                  {readGeminiKey() && <button className={BUTTON} onClick={() => void check()}>Check with AI</button>}
                </div>
                {verdict?.id === card.id && <p role="status" className="text-sm text-zinc-300">{verdict.text}</p>}
              </>
            ) : (
              <button className={BUTTON} disabled={!written.trim()} onClick={() => setShown(true)}>Show key points</button>
            )}
          </>
        ) : (
          <p className="text-sm text-zinc-300">
            {pool.length ? "No cards left here." : "No cards for this yet. Tap Next step; they’re made while this test is open."}
          </p>
        ))}

      {step === "practice" &&
        (sheets.length === 0 ? (
          <>
            <p className="text-sm text-zinc-300">No worksheet for this topic. {hint ? "Use your notes’ examples." : "Explain it out loud with one example."}</p>
            <textarea className={INPUT} rows={5} value={written} onChange={(e) => setWritten(e.target.value)} placeholder="Your work" />
            {compare ? (
              <div className={NOTES}>{notes}</div>
            ) : (
              <button className={BUTTON} disabled={!written.trim()} onClick={() => setCompare(true)}>Check against my notes</button>
            )}
          </>
        ) : practiceCards && card ? null : practiceCards || compare ? (
          sheets.map((f) => (
            <details key={f.id}>
              <summary className="text-sm text-white">{f.title}</summary>
              <div className={NOTES}>{f.text}</div>
            </details>
          ))
        ) : (
          <>
            <p className="text-sm text-zinc-300">There are no question cards from these worksheets yet. Solve a blank copy, then type your answers here.</p>
            <ul className="text-sm text-white">
              {sheets.map((f) => <li key={f.id}>{f.title}</li>)}
            </ul>
            <textarea className={INPUT} rows={5} value={written} onChange={(e) => setWritten(e.target.value)} placeholder="Your answers" />
            <button className={BUTTON} disabled={!written.trim()} onClick={() => setCompare(true)}>Show worksheets and solutions</button>
          </>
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
