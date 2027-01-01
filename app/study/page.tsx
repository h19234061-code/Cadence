"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";
import { useGeminiKey } from "@/lib/geminiKey";
import { useTodayIsoDate } from "@/lib/useToday";
import { fetchDashboardSnapshot, type CourseRecord, type DeadlineRecord } from "@/lib/firestore";
import { fetchMaterials, loadMaterialFile, type MaterialRecord } from "@/lib/materials";
import { addCards, deleteCard, fetchCards, saveCard } from "@/lib/cardStore";
import { readKind } from "@/lib/studyStyle";
import { hasSource } from "@/lib/makeCards";
import { cleanCards, dueCards, reviewCard, reviewReason, studyOrder, type CardContent, type CardGrade, type StudyCard } from "@/lib/cards";
import { upcomingTests } from "@/lib/testPlan";
import TestPlan from "@/app/study/TestPlan";
import { aiFetch } from "@/lib/apiClient";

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
  const [deadlines, setDeadlines] = useState<DeadlineRecord[]>([]);
  /** undefined until you pick: the nearest test is shown. "" means a whole class. */
  const [picked, setPicked] = useState<string>();
  const [cardsFor, setCardsFor] = useState("");
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [allCards, setCards] = useState<StudyCard[]>([]);
  const cards = allCards.filter((c) => c.course_id === courseId);
  const [queue, setQueue] = useState<StudyCard[]>([]);
  const [notes, setNotes] = useState("");
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [suggestedGrade, setSuggestedGrade] = useState<CardGrade | null>(null);
  const [busy, setBusy] = useState(false);
  const [studying, setStudying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadedAll, setLoadedAll] = useState(false);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState("");
  const today = useTodayIsoDate();
  const card = queue[0];

  useEffect(() => {
    if (!user) return;
    fetchDashboardSnapshot(user.uid)
      .then((s) => {
        setCourses(s.courses);
        setDeadlines(s.deadlines);
        setLoadedAll(true);
        setFailed(false);
        setMessage("");
      })
      .catch(() => {
        setFailed(true);
        setMessage("Couldn't load your classes. Check your connection.");
      });
  }, [user, attempt]);

  const tests = today ? upcomingTests(deadlines, today) : [];
  const test = picked === "" ? undefined : (tests.find((t) => t.id === picked) ?? tests[0]);
  const testCourse = test?.course_id;
  const testId = test?.id;

  useEffect(() => {
    if (!user || !testCourse) return;
    let alive = true;
    Promise.all([fetchCards(user.uid, testCourse), fetchMaterials(user.uid, testCourse)])
      .then(([saved, list]) => {
        if (!alive) return;
        setCourseId(testCourse);
        setCards(saved);
        setMaterials(list);
        setCardsFor(testCourse);
        setFailed(false);
        setMessage("");
      })
      .catch(() => {
        setFailed(true);
        setMessage("Couldn't load your cards. Check your connection.");
      });
    return () => {
      alive = false;
    };
  }, [user, testCourse, testId, attempt]);

  const chooseClass = async (id: string) => {
    setPicked("");
    setCardsFor("");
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
      setCardsFor(id);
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
    const response = await aiFetch("/api/cards", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-gemini-key": geminiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(65_000),
    });
    const data = (await response.json().catch(() => ({}))) as Reply;
    if (!response.ok) throw new Error(data.error ?? "The AI didn't answer. Try again.");
    return data;
  };

  const make = (source: () => Promise<object>) =>
    run(async () => {
      if (!user) return;
      const from = await source();
      const style = readKind(user.uid, courseId, courses.find((c) => c.id === courseId)?.name ?? "");
      const data = await askAi({ action: "make", style, ...from });
      // Text can be checked line by line; a photo or PDF can't, so those cards show no source.
      const fresh = cleanCards(data.cards, cards.map((c) => c.question)).flatMap((c) =>
        "text" in from && typeof from.text === "string"
          ? hasSource(c.source, from.text) ? [c] : []
          : [{ question: c.question, answer: c.answer }]
      );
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
    setSuggestedGrade(null);
  };

  const grade = (value: CardGrade) => {
    if (!user || !card) return;
    const next = reviewCard(card, value, today, test?.course_id === card.course_id ? test.due_date : undefined);
    setMessage("");
    setCards((list) => list.map((c) => (c.id === next.id ? next : c)));
    // A card you missed, or only partly got, comes round again before the session ends.
    setQueue(([, ...rest]) => (value !== "GOT" ? [...rest, next] : rest));
    clearAnswer();
    saveCard(user.uid, next).catch(() => setMessage("A mark couldn't be saved. Check your connection."));
  };

  const remove = (target: StudyCard) =>
    run(async () => {
      if (!user) return;
      await deleteCard(user.uid, target.id);
      setCards((list) => list.filter((c) => c.id !== target.id));
      setQueue((list) => list.filter((c) => c.id !== target.id));
      clearAnswer();
    });

  const edit = (target: StudyCard, change: Partial<StudyCard>) =>
    setCards((list) => list.map((c) => (c.id === target.id ? { ...c, ...change } : c)));

  const due = dueCards(cards.filter((c) => !c.unseen), today);

  if (!user) return <p className="p-6 text-sm text-zinc-400">Sign in to study.</p>;

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <h1 className="text-xl font-semibold text-white">Study</h1>
      {!studying && (
      <select aria-label="Class" className={INPUT} value={test ? `test:${test.id}` : courseId}
        disabled={busy}
        onChange={(e) => {
          setQueue([]);
          clearAnswer();
          const id = e.target.value.replace(/^test:/, "");
          if (id === e.target.value) return void chooseClass(id);
          setCardsFor("");
          setPicked(id);
        }}
      >
        <option value="">Choose a test or class</option>
        <optgroup label="Tests">
          {tests.map((t) => (
            <option key={t.id} value={`test:${t.id}`}>{t.title} · {courses.find((c) => c.id === t.course_id)?.name} · {t.due_date}</option>
          ))}
        </optgroup>
        <optgroup label="Whole class">
          {courses.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </optgroup>
      </select>
      )}
      {message && <p role="status" className="text-sm text-amber-200">{message}</p>}
      {busy && <p className="text-xs text-zinc-400">Working…</p>}
      {failed && <button className={BUTTON} onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>Try again</button>}
      {!failed && !card && (!loadedAll || (test && cardsFor !== test.course_id)) && (
        <p className="text-sm text-zinc-400">Loading your test…</p>
      )}
      {loadedAll && tests.length === 0 && !courseId && (
        <p className="text-sm text-zinc-400">
          No test with a date is coming up. <Link href="/" className="underline">Sync or add one</Link>, or choose a class.
        </p>
      )}

      {card ? (
        <div className={`${BOX} space-y-3`}>
          <p className="text-xs text-zinc-400">{queue.length} left</p>
          <p className="text-xs text-zinc-500">{reviewReason(card, today)}</p>
          <p className="text-base text-white">{card.question}</p>
          <textarea className={INPUT} rows={4} placeholder="Answer from memory" value={typed} onChange={(e) => setTyped(e.target.value)} />
          {!shown ? (
            <button className={BUTTON} disabled={!typed.trim()} onClick={() => setShown(true)}>Show key points</button>
          ) : (
            <>
              <p className="whitespace-pre-wrap rounded-lg bg-[#09090B] p-3 text-sm text-zinc-200">{card.answer}</p>
              <p className="text-xs text-zinc-400">{card.source ? `In your notes: “${card.source}”` : "Not checked against your notes."}</p>
              <div className="flex flex-wrap gap-2">
                {GRADES.map(([value, label]) => (
                  <button key={value} className={BUTTON} disabled={busy} onClick={() => grade(value)}>{label}</button>
                ))}
                <button
                  className={BUTTON}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const data = await askAi({ action: "check", question: card.question, answer: card.answer, typed });
                      const label = GRADES.find(([v]) => v === data.grade)?.[1];
                      setSuggestedGrade(data.grade ?? null);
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
          {suggestedGrade && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#27272A] bg-[#09090B] p-3">
              <p className="text-xs text-zinc-300">AI grade suggestion: {GRADES.find(([value]) => value === suggestedGrade)?.[1]}</p>
              <button className={BUTTON} disabled={busy} onClick={() => grade(suggestedGrade)}>
                Use this grade for my review schedule
              </button>
            </div>
          )}
        </div>
      ) : courseId && cardsFor === courseId ? (
        <>
          {test && test.course_id === courseId && (
            <TestPlan
              key={test.id}
              uid={user.uid}
              testId={test.id}
              testDay={test.due_date}
              nearest={test.id === tests[0]?.id}
              courseId={courseId}
              courseName={courses.find((c) => c.id === courseId)?.name}
              today={today}
              geminiKey={geminiKey ?? ""}
              cards={cards}
              onAdded={(added) => setCards((list) => [...list.filter((c) => !added.some((n) => n.id === c.id)), ...added])}
              onChanged={(changed) => setCards((list) => list.map((c) => changed.find((n) => n.id === c.id) ?? c))}
              onDeleted={(id) => setCards((list) => list.filter((c) => c.id !== id))}
              onStudying={setStudying}
            />
          )}
          {!studying && (
          <>
          <button className={`${BUTTON} w-full`} disabled={busy || due.length === 0} onClick={() => { clearAnswer(); setQueue(due); }}>
            {due.length ? `Quick review (${due.length} due cards)` : cards.length ? "Nothing due today" : "Make some cards first"}
          </button>
          {cards.some((c) => c.mistake) && (
            <button className={`${BUTTON} w-full`} disabled={busy} onClick={() => { clearAnswer(); setQueue(cards.filter((c) => c.mistake).sort(studyOrder)); }}>
              Mistake list ({cards.filter((c) => c.mistake).length}): right on 2 separate days clears one
            </button>
          )}
          <details className="space-y-3" open={cards.length === 0 || undefined}>
            <summary className="text-sm text-zinc-300">More tools: make or edit cards</summary>
          <div className={`${BOX} space-y-3`}>
            <h2 className="text-sm font-medium text-white">Make cards</h2>
            {/* A test makes cards from synced files itself, so they are not listed again. */}
            {materials.filter((m) => !test || !m.name.startsWith("Auto: ")).map((m) => (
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
              <p className="mt-2 text-xs text-zinc-400">A card you Save is never replaced when cards are remade. A few worksheet questions stay hidden until a mock.</p>
              {cards.filter((c) => !c.unseen).map((c) => (
                <div key={c.id} className="mt-3 space-y-1">
                  <input aria-label="Question" className={INPUT} value={c.question} onChange={(e) => edit(c, { question: e.target.value })} />
                  <textarea aria-label="Key points" className={INPUT} rows={2} value={c.answer} onChange={(e) => edit(c, { answer: e.target.value })} />
                  <div className="flex gap-2">
                    <button
                      className={BUTTON}
                      disabled={busy}
                      onClick={() => {
                        edit(c, { keep: true });
                        void run(() => saveCard(user.uid, { ...c, keep: true }));
                      }}
                    >
                      Save
                    </button>
                    <button className={BUTTON} disabled={busy} onClick={() => void remove(c)}>Delete</button>
                  </div>
                </div>
              ))}
            </details>
          )}
          </details>
          </>
          )}
        </>
      ) : null}
    </div>
  );
}
