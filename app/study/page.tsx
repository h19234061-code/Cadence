"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";
import { useGeminiKey } from "@/lib/geminiKey";
import { useTodayIsoDate } from "@/lib/useToday";
import { fetchDashboardSnapshot, type CourseRecord } from "@/lib/firestore";
import { fetchMaterials, loadMaterialFile, type MaterialRecord } from "@/lib/materials";
import { addCards, deleteCard, fetchCards, saveCard } from "@/lib/cardStore";
import { cleanCards, dueCards, reviewCard, type CardContent, type CardGrade, type StudyCard } from "@/lib/cards";

const BOX = "rounded-xl border border-[#27272A] bg-[#111114] p-4";
const INPUT = "w-full rounded-lg border border-[#27272A] bg-[#09090B] p-3 text-sm text-zinc-100";
const BUTTON =
  "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B] disabled:opacity-40";
const GRADES: Array<[CardGrade, string]> = [["GOT", "Got it"], ["PARTLY", "Partly"], ["MISSED", "Missed"]];

interface Reply {
  cards?: CardContent[];
  grade?: CardGrade | null;
  feedback?: string;
  error?: string;
}

export default function StudyPage() {
  const { user } = useAuth();
  const geminiKey = useGeminiKey();
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [courseId, setCourseId] = useState("");
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [cards, setCards] = useState<StudyCard[]>([]);
  const [queue, setQueue] = useState<StudyCard[]>([]);
  const [notes, setNotes] = useState("");
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const today = useTodayIsoDate();
  const card = queue[0];

  useEffect(() => {
    if (!user) return;
    fetchDashboardSnapshot(user.uid)
      .then((s) => setCourses(s.courses))
      .catch(() => setMessage("Couldn't load your classes."));
  }, [user]);

  const chooseClass = async (id: string) => {
    setCourseId(id);
    setCards([]);
    setQueue([]);
    setMaterials([]);
    setMessage("");
    if (!user || !id) return;
    setBusy(true);
    await run(async () => {
      const [saved, files] = await Promise.all([fetchCards(user.uid, id), fetchMaterials(user.uid, id)]);
      setCards(saved);
      setMaterials(files);
    });
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const askAi = async (body: object): Promise<Reply> => {
    if (!geminiKey) throw new Error("Add your Gemini key on the tutor page first.");
    const response = await fetch("/api/cards", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-gemini-key": geminiKey },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => ({}))) as Reply;
    if (!response.ok) throw new Error(data.error ?? "The AI didn't answer. Try again.");
    return data;
  };

  const make = (source: () => Promise<object>) =>
    run(async () => {
      if (!user) return;
      const data = await askAi({ action: "make", ...(await source()) });
      const fresh = cleanCards(data.cards, cards.map((c) => c.question));
      if (fresh.length === 0) throw new Error("No new cards could be made from that.");
      const added = await addCards(user.uid, courseId, fresh, today);
      setCards((list) => [...list, ...added]);
      setNotes("");
      setMessage(`Added ${added.length} cards. Check them against your notes.`);
    });

  const clearAnswer = () => {
    setTyped("");
    setShown(false);
    setFeedback("");
  };

  const grade = (value: CardGrade) =>
    run(async () => {
      if (!user || !card) return;
      const next = reviewCard(card, value, today);
      await saveCard(user.uid, next);
      setCards((list) => list.map((c) => (c.id === next.id ? next : c)));
      // A missed card comes round again before the session ends.
      setQueue(([, ...rest]) => (value === "MISSED" ? [...rest, next] : rest));
      clearAnswer();
    });

  const remove = (target: StudyCard) =>
    run(async () => {
      if (!user) return;
      await deleteCard(user.uid, target.id);
      setCards((list) => list.filter((c) => c.id !== target.id));
      setQueue((list) => list.filter((c) => c.id !== target.id));
      clearAnswer();
    });

  const edit = (target: StudyCard, change: Partial<CardContent>) =>
    setCards((list) => list.map((c) => (c.id === target.id ? { ...c, ...change } : c)));

  const due = dueCards(cards, today);

  if (!user) return <p className="p-6 text-sm text-zinc-400">Sign in to study.</p>;

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <h1 className="text-xl font-semibold text-white">Study</h1>
      <select aria-label="Class" className={INPUT} value={courseId} disabled={busy} onChange={(e) => void chooseClass(e.target.value)}>
        <option value="">Choose a class</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      {message && <p role="status" className="text-sm text-amber-200">{message}</p>}
      {busy && <p className="text-xs text-zinc-400">Working…</p>}

      {card ? (
        <div className={`${BOX} space-y-3`}>
          <p className="text-xs text-zinc-400">{queue.length} left</p>
          <p className="text-base text-white">{card.question}</p>
          <textarea className={INPUT} rows={4} placeholder="Answer from memory" value={typed} onChange={(e) => setTyped(e.target.value)} />
          {!shown ? (
            <button className={BUTTON} disabled={!typed.trim()} onClick={() => setShown(true)}>Show key points</button>
          ) : (
            <>
              <p className="whitespace-pre-wrap rounded-lg bg-[#09090B] p-3 text-sm text-zinc-200">{card.answer}</p>
              <div className="flex flex-wrap gap-2">
                {GRADES.map(([value, label]) => (
                  <button key={value} className={BUTTON} disabled={busy} onClick={() => void grade(value)}>{label}</button>
                ))}
                <button
                  className={BUTTON}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const data = await askAi({ action: "check", question: card.question, answer: card.answer, typed });
                      const label = GRADES.find(([v]) => v === data.grade)?.[1];
                      setFeedback([label, data.feedback].filter(Boolean).join(": "));
                    })
                  }
                >
                  Check with AI
                </button>
              </div>
            </>
          )}
          <div className="flex gap-2">
            <button
              className={BUTTON}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const data = await askAi({ action: "explain", question: card.question, answer: card.answer });
                  setFeedback(data.feedback ?? "");
                })
              }
            >
              Explain
            </button>
            <button className={BUTTON} onClick={() => { setQueue([]); clearAnswer(); }}>Stop</button>
          </div>
          {feedback && <p className="whitespace-pre-wrap text-sm text-zinc-300">{feedback}</p>}
        </div>
      ) : courseId ? (
        <>
          <button className={`${BUTTON} w-full`} disabled={busy || due.length === 0} onClick={() => { clearAnswer(); setQueue(due); }}>
            {due.length ? `Start session (${due.length} cards)` : cards.length ? "Nothing due today" : "Make some cards first"}
          </button>
          <div className={`${BOX} space-y-3`}>
            <h2 className="text-sm font-medium text-white">Make cards</h2>
            {materials.map((m) => (
              <button
                key={m.id}
                className={`${BUTTON} block w-full text-left`}
                disabled={busy}
                onClick={() =>
                  void make(async () =>
                    m.kind === "note"
                      ? { text: m.text }
                      : { mimeType: m.mime_type, data: await loadMaterialFile(user.uid, m) }
                  )
                }
              >
                From: {m.name}
              </button>
            ))}
            <textarea className={INPUT} rows={5} placeholder="Or paste your notes here" value={notes} onChange={(e) => setNotes(e.target.value)} />
            <button className={BUTTON} disabled={busy || !notes.trim()} onClick={() => void make(async () => ({ text: notes }))}>
              Make cards from these notes
            </button>
            {geminiKey === "" && <Link href="/tutor" className="block text-xs text-zinc-400 underline">Add your Gemini key</Link>}
          </div>
          {cards.length > 0 && (
            <details className={BOX}>
              <summary className="text-sm text-white">All cards ({cards.length})</summary>
              {cards.map((c) => (
                <div key={c.id} className="mt-3 space-y-1">
                  <input aria-label="Question" className={INPUT} value={c.question} onChange={(e) => edit(c, { question: e.target.value })} />
                  <textarea aria-label="Key points" className={INPUT} rows={2} value={c.answer} onChange={(e) => edit(c, { answer: e.target.value })} />
                  <div className="flex gap-2">
                    <button className={BUTTON} disabled={busy} onClick={() => void run(() => saveCard(user.uid, c))}>Save</button>
                    <button className={BUTTON} disabled={busy} onClick={() => void remove(c)}>Delete</button>
                  </div>
                </div>
              ))}
            </details>
          )}
        </>
      ) : null}
    </div>
  );
}
