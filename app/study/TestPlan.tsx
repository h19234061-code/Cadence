"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchClassFiles, saveVaultItems } from "@/features/vault/repository";
import { extractPages } from "@/features/vault/extract";
import type { VaultFile } from "@/features/vault/types";
import { suggestMaterialRole } from "@/features/vault/roles";
import { fetchMaterials } from "@/lib/materials";
import { addCards, saveCard } from "@/lib/cardStore";
import { applyMark, cleanCards, DAILY_CARD_CALLS, takeCardCalls, topicColour, type CardContent, type StudyCard, type TopicMark } from "@/lib/cards";
import Session, { readSession } from "@/app/study/Session";
import { nextSession, type Session as Planned } from "@/lib/session";
import { fetchPlan, saveCarded, savePlan, sortFiles, topicsForTest, type TestPlan as Plan } from "@/lib/testPlan";

const BOX = "rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-2";
const INPUT = "w-full rounded-lg border border-[#27272A] bg-[#09090B] p-2 text-sm text-zinc-100";
const BUTTON = "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B]";
/** The most text sent for one set of cards, and the most sets for one file. */
const PART = 40_000;
const PARTS = 3;
/** Files turned into cards before asking, so one visit can't use up your Gemini limit. */
const PER_VISIT = 5;
/** Files being made into cards right now, kept when this screen closes and reopens. */
const making = new Set<string>();
const COLOURS: Record<TopicMark, [string, string]> = { RED: ["🔴", "Red"], YELLOW: ["🟡", "Yellow"], GREEN: ["🟢", "Green"] };

/** The daily limit you set on the dashboard, or 0 when there isn't one. */
function dailyMinutes(): number {
  try {
    return Number(window.localStorage.getItem("cadence_daily_minutes")) || 0;
  } catch {
    return 0;
  }
}

function forgetSession(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage is blocked, so there was nothing to resume.
  }
}

interface Props {
  uid: string;
  testId: string;
  testDay: string;
  courseId: string;
  today: string;
  geminiKey: string;
  cards: StudyCard[];
  onAdded: (added: StudyCard[]) => void;
  onChanged: (changed: StudyCard[]) => void;
  onDeleted: (id: string) => void;
}

export default function TestPlan({ uid, testId, testDay, courseId, today, geminiKey, cards, onAdded, onChanged, onDeleted }: Props) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [status, setStatus] = useState("Loading your topics…");
  const [run, setRun] = useState(0);
  const [newTopic, setNewTopic] = useState("");
  const [pasted, setPasted] = useState<Record<string, string>>({});
  const sessionKey = `cadence_session_${uid}_${testId}`;
  const [active, setActive] = useState<Planned | null>(() => readSession(sessionKey, today)?.session ?? null);
  const planRef = useRef<Plan>({ topics: [], placed: {}, carded: {} });
  const cardsRef = useRef(cards);
  const stopped = useRef(false);

  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);

  const where = useMemo(() => (plan ? sortFiles(files, plan) : new Map<string, string>()), [files, plan]);

  // Gives each card its topic's colour, so weak topics come back sooner.
  useEffect(() => {
    if (!plan) return;
    const changed = plan.topics.flatMap((topic) => {
      const own = cards.filter((c) => c.source_id && where.get(c.source_id) === topic.id);
      const mark = topicColour(topic, own, today);
      return own.filter((c) => (c.mark ?? null) !== mark).map((c) => applyMark(c, mark, today));
    });
    if (changed.length === 0) return;
    Promise.all(changed.map((c) => saveCard(uid, c)))
      .then(() => onChanged(changed))
      .catch(() => setStatus("The topic colours couldn't be saved. Check your connection."));
    // onChanged is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, where, cards, today, uid]);

  const update = async (next: Plan) => {
    planRef.current = next;
    setPlan(next);
    await savePlan(uid, testId, next).catch(() => setStatus("That change couldn't be saved. Check your connection."));
  };

  const loadFiles = async () => {
    const result = await fetchClassFiles(uid, courseId);
    if (!result.ok) throw new Error(result.error.message);
    const list = result.value.filter((f) => !f.removed && !/study.?guide/i.test(f.title));
    setFiles(list);
    return list;
  };

  useEffect(() => {
    let alive = true;
    stopped.current = false;
    const work = async () => {
      const [saved, materials, list] = await Promise.all([fetchPlan(uid, testId), fetchMaterials(uid, courseId), loadFiles()]);
      if (!alive) return;
      planRef.current = saved ?? { topics: topicsForTest(materials, testId), placed: {}, carded: {} };
      setPlan(planRef.current);
      // Keep the topics, unless none were found: a later Sync may find them.
      if (!saved && planRef.current.topics.length > 0) await savePlan(uid, testId, planRef.current);

      const where = sortFiles(list, planRef.current);
      const todo = list.filter(
        (f) => where.get(f.id) && planRef.current.carded[f.id] !== f.contentHash && !cardsRef.current.some((c) => c.source_id === f.id)
      );
      if (todo.length > 0 && !geminiKey) return setStatus("Add your Gemini key on the tutor page to make cards.");
      const waiting = todo.filter((f) => !making.has(f.id));
      for (const [i, file] of waiting.slice(0, PER_VISIT).entries()) {
        if (!alive || stopped.current) return setStatus("");
        if (!takeCardCalls(today, Math.min(PARTS, Math.ceil(file.text.length / PART)))) {
          return setStatus(`Card making has used today's ${DAILY_CARD_CALLS} AI requests. It carries on tomorrow.`);
        }
        setStatus(`Making cards ${i + 1} of ${Math.min(PER_VISIT, waiting.length)}: ${file.title}`);
        const questions = cardsRef.current.map((c) => c.question);
        const fresh: CardContent[] = [];
        making.add(file.id);
        try {
        for (let at = 0; at < file.text.length && at < PART * PARTS; at += PART) {
          const res = await fetch("/api/cards", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-gemini-key": geminiKey },
            body: JSON.stringify({ action: "make", count: 8, text: file.text.slice(at, at + PART) }),
            signal: AbortSignal.timeout(65_000),
          });
          const data = (await res.json().catch(() => ({}))) as { cards?: unknown; error?: string };
          if (!res.ok) throw new Error(data.error ?? "The AI didn't answer.");
          const part: CardContent[] = cleanCards(data.cards, [...questions, ...fresh.map((c) => c.question)]);
          fresh.push(...part);
          // Saved part by part, so a failure later keeps what was made.
          const added = part.length > 0 ? await addCards(uid, courseId, part, today, file.id) : [];
          cardsRef.current = [...cardsRef.current, ...added];
          onAdded(added);
        }
        await saveCarded(uid, testId, file.id, file.contentHash);
        planRef.current = { ...planRef.current, carded: { ...planRef.current.carded, [file.id]: file.contentHash } };
        } finally {
          making.delete(file.id);
        }
        if (!alive) return;
      }
      setStatus(waiting.length > PER_VISIT ? `${waiting.length - PER_VISIT} more files have no cards yet.` : "");
    };
    work().catch((err: unknown) => {
      if (alive) setStatus(`${err instanceof Error ? err.message : "Something went wrong."} Your saved cards still work.`);
    });
    return () => {
      alive = false;
    };
    // Runs once per test, and again after "Try again" or new notes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, testId, courseId, geminiKey, run]);

  const addNotes = async (topic: Plan["topics"][number], text: string) => {
    const before = new Set(files.map((f) => f.id));
    const title = `My notes - ${topic.name}`;
    const result = await saveVaultItems(uid, [
      { title, text, classId: courseId, topic: topic.name, sourceType: "notes", materialRole: suggestMaterialRole(title), visualRefs: [], schedule: null, scope: "", externalSourceId: null },
    ]);
    if (!result.ok) return setStatus(result.error.message);
    const added = (await loadFiles()).filter((f) => !before.has(f.id));
    if (added.length === 0) return setStatus("Those notes are already saved.");
    await update({ ...planRef.current, placed: { ...planRef.current.placed, ...Object.fromEntries(added.map((f) => [f.id, topic.id])) } });
    setPasted((p) => ({ ...p, [topic.id]: "" }));
    setRun((n) => n + 1);
  };

  if (!plan) return <p role="status" className="text-sm text-zinc-400">{status}</p>;

  const groups = [...plan.topics, { id: "", name: "Unsorted" }];

  const cardsIn = (topicId: string) => cards.filter((c) => c.source_id && where.get(c.source_id) === topicId);
  const done = plan.done ?? {};
  const upcoming = nextSession(
    plan.topics.map((t) => ({ id: t.id, mark: topicColour(t, cardsIn(t.id), today) })),
    done,
    today,
    testDay,
    dailyMinutes()
  );
  const nameOf = (id: string) => plan.topics.find((t) => t.id === id)?.name ?? "";
  const studiedToday = Object.values(done).includes(today);
  const notStarted = plan.topics.filter((t) => !done[t.id]).length;

  if (active) {
    return (
      <Session
        uid={uid}
        today={today}
        session={active}
        storageKey={sessionKey}
        topic={nameOf(active.topicId)}
        files={files.filter((f) => where.get(f.id) === active.topicId)}
        topicCards={cardsIn(active.topicId)}
        testCards={plan.topics.flatMap((t) => cardsIn(t.id))}
        onChanged={onChanged}
        onDeleted={onDeleted}
        onClose={() => {
          forgetSession(sessionKey);
          setActive(null);
        }}
        onRate={(mark) => {
          void update({
            ...planRef.current,
            topics: planRef.current.topics.map((t) => (t.id === active.topicId ? { ...t, rated: { mark, day: today } } : t)),
            done: { ...planRef.current.done, [active.topicId]: today },
          });
          forgetSession(sessionKey);
          setActive(null);
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      {upcoming && (
        <div className={BOX}>
          <p className="text-sm text-white">
            {studiedToday ? "Done for today. Next up: " : "Do this now: "}
            {nameOf(upcoming.topicId)}
          </p>
          <p className="text-xs text-zinc-400">
            {upcoming.final ? "Final days: weak topics and timed mixed practice." : `${notStarted} topics not started yet.`}
          </p>
          <button className={`${BUTTON} w-full`} onClick={() => setActive(upcoming)}>
            {studiedToday ? "Do another session" : "Start session"} ({upcoming.steps.reduce((sum, s) => sum + s.minutes, 0)} min)
          </button>
        </div>
      )}
      {status && (
        <div role="status" className="flex items-center gap-2 text-xs text-amber-200">
          <span className="flex-1">{status}</span>
          <button className={BUTTON} onClick={() => { stopped.current = true; }}>Stop</button>
          <button className={BUTTON} onClick={() => setRun((n) => n + 1)}>Continue</button>
        </div>
      )}
      {plan.topics.length === 0 && <p className="text-sm text-zinc-400">No topics found in this test’s study guide. Add them below.</p>}
      {groups.map((topic) => {
        const own = files.filter((f) => where.get(f.id) === topic.id);
        if (topic.id === "" && own.length === 0) return null;
        const topicCards = cards.filter((c) => own.some((f) => f.id === c.source_id));
        const count = topicCards.length;
        const chosen = "mark" in topic ? topic.mark : undefined;
        const mark = topic.id && "name" in topic ? topicColour(topic as Plan["topics"][number], topicCards, today) : null;
        const setMark = (value: TopicMark | null) =>
          void update({
            ...planRef.current,
            topics: planRef.current.topics.map((t) => (t.id !== topic.id ? t : value ? { ...t, mark: value } : { id: t.id, name: t.name, ...(t.rated ? { rated: t.rated } : {}) })),
          });
        return (
          <details key={topic.id} className={BOX}>
            <summary className="text-sm text-white">
              {mark ? `${COLOURS[mark][0]} ` : topic.id ? "⚪ " : ""}
              {topic.name} <span className="text-xs text-zinc-400">· {own.length} files · {count} cards</span>
            </summary>
            {topic.id && (
              <div className="flex gap-2">
                <input
                  aria-label="Topic name"
                  className={INPUT}
                  defaultValue={topic.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (name && name !== topic.name) void update({ ...planRef.current, topics: planRef.current.topics.map((t) => (t.id === topic.id ? { ...t, name } : t)) });
                  }}
                />
                <button className={BUTTON} onClick={() => void update({ ...planRef.current, topics: planRef.current.topics.filter((t) => t.id !== topic.id) })}>Remove</button>
              </div>
            )}
            {topic.id && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span>How well do you know it?</span>
                {(Object.keys(COLOURS) as TopicMark[]).map((value) => (
                  <button key={value} className={`${BUTTON} ${chosen === value ? "bg-[#27272A]" : ""}`} aria-pressed={chosen === value} onClick={() => setMark(value)}>
                    {COLOURS[value][1]}
                  </button>
                ))}
                <button className={`${BUTTON} ${chosen ? "" : "bg-[#27272A]"}`} aria-pressed={!chosen} onClick={() => setMark(null)}>Auto</button>
              </div>
            )}
            {own.map((f) => (
              <div key={f.id} className="flex items-center gap-2 text-xs text-zinc-300">
                <span className="min-w-0 flex-1 truncate" title={f.title}>{f.title}</span>
                <select
                  aria-label={`Topic for ${f.title}`}
                  className="max-w-32 rounded border border-[#27272A] bg-[#09090B] p-1"
                  value={topic.id}
                  onChange={(e) => void update({ ...planRef.current, placed: { ...planRef.current.placed, [f.id]: e.target.value } })}
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </div>
            ))}
            {topic.id && own.length === 0 && (
              <>
                <p className="text-xs text-zinc-400">Nothing found. Paste your notes or choose a file.</p>
                <textarea className={INPUT} rows={4} value={pasted[topic.id] ?? ""} onChange={(e) => setPasted({ ...pasted, [topic.id]: e.target.value })} />
                <button className={BUTTON} disabled={!pasted[topic.id]?.trim()} onClick={() => void addNotes(topic, pasted[topic.id])}>Save notes</button>
                <input
                  type="file"
                  aria-label="Choose a file"
                  className="block text-xs text-zinc-400"
                  accept=".pdf,.pptx,.ppsx,.docx,.txt"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void extractPages(file).then((pages) => addNotes(topic, pages.join("\n"))).catch((err: unknown) => setStatus(err instanceof Error ? err.message : "That file couldn't be read."));
                  }}
                />
              </>
            )}
          </details>
        );
      })}
      <div className="flex gap-2">
        <input aria-label="New topic" className={INPUT} placeholder="Add a topic" value={newTopic} onChange={(e) => setNewTopic(e.target.value)} />
        <button
          className={BUTTON}
          disabled={!newTopic.trim()}
          onClick={() => {
            void update({ ...planRef.current, topics: [...planRef.current.topics, { id: `u${Date.now()}`, name: newTopic.trim() }] });
            setNewTopic("");
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}
