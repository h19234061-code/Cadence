"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchClassFiles, saveVaultItems } from "@/features/vault/repository";
import { extractPages } from "@/features/vault/extract";
import type { VaultFile } from "@/features/vault/types";
import { suggestMaterialRole } from "@/features/vault/roles";
import { fetchMaterials } from "@/lib/materials";
import { isStudyGuide } from "@/lib/classify";
import { addCards, fetchCards, saveCard, swapCards } from "@/lib/cardStore";
import { isUnchecked, planSwap } from "@/lib/remake";
import { applyMark, beforeTest, cleanCards, plusDays, DAILY_CARD_CALLS, takeCardCalls, type CardContent, type StudyCard, type TopicMark } from "@/lib/cards";
import ExamTools from "@/app/study/ExamTools";
import MockExam from "@/app/study/MockExam";
import { useMissing } from "@/lib/missingFiles";
import MissingFiles from "@/app/study/MissingFiles";
import ReadyCheck from "@/app/study/ReadyCheck";
import { driveUrl, type ReadyState } from "@/lib/ready";
import Session, { readSession } from "@/app/study/Session";
import { setStyle, useKind } from "@/lib/studyStyle";
import { EXAM_DRILL, GUIDES, type Kind } from "@/lib/subjects";
import { FINAL_DAYS, isWorksheet, nextSession, type Session as Planned } from "@/lib/session";
import { cardStart, hasSource, inText, makeFileCards, partsLeft, PART, PARTS } from "@/lib/makeCards";
import { onceAcrossTabs } from "@/lib/lock";
import { AI_BATCH, readWithAi } from "@/lib/sortWithAi";
import { planColour, fetchPlan, needsCheck, saveCarded, savePlan, savePlanChange, sortFiles, topicsForTest, verdictVersion, withMaterial, withSheet, type TestPlan as Plan } from "@/lib/testPlan";
import { aiFetch } from "@/lib/apiClient";

const BOX = "rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-2";
const INPUT = "w-full rounded-lg border border-[#27272A] bg-[#09090B] p-2 text-sm text-zinc-100";
const BUTTON = "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B]";
/** Today's AI requests a later test may use. The rest are kept for your nearest one. */
const LATER_TEST_CALLS = 5;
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
  /** The nearest test gets today's AI requests first. */
  nearest?: boolean;
  courseId: string;
  courseName?: string;
  today: string;
  geminiKey: string;
  cards: StudyCard[];
  onAdded: (added: StudyCard[]) => void;
  onChanged: (changed: StudyCard[]) => void;
  onDeleted: (id: string) => void;
  /** True while a study session is on screen. */
  onStudying?: (studying: boolean) => void;
}

export default function TestPlan({ uid, testId, testDay, nearest = true, courseId, courseName = "", today, geminiKey, cards, onAdded, onChanged, onDeleted, onStudying }: Props) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [savedSources, setSavedSources] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState("Loading your topics…");
  const [run, setRun] = useState(0);
  const [guideText, setGuideText] = useState("");
  const [guide, setGuide] = useState<Plan["topics"]>([]);
  const [newTopic, setNewTopic] = useState("");
  const [removing, setRemoving] = useState("");
  const [remaking, setRemaking] = useState("");
  const [working, setWorking] = useState(false);
  const [pasted, setPasted] = useState<Record<string, string>>({});
  const sessionKey = `cadence_session_${uid}_${testId}`;
  const kind = useKind(uid, courseId, courseName);
  const [active, setActive] = useState<Planned | null>(() => readSession(sessionKey, today)?.session ?? null);
  // A mock exam in progress when you open the screen must stay in view.
  const [inMock] = useState(() => {
    try {
      return Boolean(window.localStorage.getItem(`cadence_mock_${uid}_${testId}`));
    } catch {
      return false;
    }
  });
  const record = useMissing(uid, courseId);
  const missing = record?.items.filter((i) => !record.hidden.includes(i.id) && !savedSources.has(`classroom-file:${i.id}`)).length ?? 0;
  const studying = active !== null;
  useEffect(() => {
    onStudying?.(studying);
    return () => onStudying?.(false);
  }, [studying, onStudying]);
  const planRef = useRef<Plan>({ topics: [], placed: {}, carded: {} });
  const cardsRef = useRef(cards);
  const stopped = useRef(false);
  const activeRef = useRef(active);
  const mounted = useRef(true);

  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const where = useMemo(() => (plan ? sortFiles(files, plan) : new Map<string, string>()), [files, plan]);

  // Gives each card its topic's colour, so weak topics come back sooner.
  useEffect(() => {
    if (!plan) return;
    const changed = plan.topics.flatMap((topic) => {
      const own = cards.filter((c) => c.source_id && where.get(c.source_id) === topic.id);
      const mark = planColour(plan, topic, own, today);
      // Every fourth new worksheet question is kept for a mock, until the final days.
      const release = today >= plusDays(testDay, -FINAL_DAYS);
      const fresh = own
        .filter((c) => c.unseen === undefined && !c.last && files.some((f) => f.id === c.source_id && isWorksheet(withSheet(f, plan))))
        .map((c) => c.id)
        .sort();
      return own.flatMap((c) => {
        let next = beforeTest((c.mark ?? null) !== mark ? applyMark(c, mark, today) : c, today, testDay);
        const at = fresh.indexOf(c.id);
        // Also shown again: cards of a file that turned out to be notes, not a worksheet.
        const notes = files.some((f) => f.id === c.source_id && !isWorksheet(withSheet(f, plan)));
        if (next.unseen && (release || notes)) next = { ...next, unseen: false };
        else if (!release && at >= 0) next = { ...next, unseen: at % 4 === 3 };
        return next.mark !== c.mark || next.due !== c.due || next.unseen !== c.unseen ? [next] : [];
      });
    });
    if (changed.length === 0) return;
    Promise.all(changed.map((c) => saveCard(uid, c)))
      .then(() => onChanged(changed))
      .catch(() => setStatus("The topic colours couldn't be saved. Check your connection."));
    // onChanged is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, where, cards, today, uid]);

  /** `saved` is the part of the change to write. */
  const update = async (next: Plan, saved: Partial<Plan>) => {
    planRef.current = next;
    setPlan(next);
    await savePlanChange(uid, testId, saved).catch(() => setStatus("That change couldn't be saved. Check your connection."));
  };
  /** The change is applied again to the latest saved topics, so another device's edits survive. */
  const changeTopics = async (change: (topics: Plan["topics"]) => Plan["topics"], done?: Record<string, string>) => {
    const extra = done ? { done } : {};
    const local = change(planRef.current.topics);
    planRef.current = { ...planRef.current, topics: local, done: { ...planRef.current.done, ...done } };
    setPlan(planRef.current);
    try {
      const latest = await fetchPlan(uid, testId).catch(() => null);
      const topics = latest?.topics.length ? change(latest.topics) : local;
      planRef.current = { ...planRef.current, topics };
      setPlan(planRef.current);
      await savePlanChange(uid, testId, { topics, ...extra });
    } catch {
      setStatus("That change couldn't be saved. Check your connection.");
    }
  };
  const editTopic = (id: string, edit: (topic: Plan["topics"][number]) => Plan["topics"][number]) =>
    changeTopics((topics) => topics.map((t) => (t.id === id ? edit(t) : t)));
  const place = (moved: Record<string, string>) =>
    update({ ...planRef.current, placed: { ...planRef.current.placed, ...moved } }, { placed: moved });

  /** Saves only what changed, so ticks made on your other device stay. */
  const saveReady = (change: ReadyState) => {
    const old = planRef.current.ready ?? {};
    const ready: ReadyState = {
      right: { ...old.right, ...change.right },
      wrong: { ...old.wrong, ...change.wrong },
      sheets: { ...old.sheets, ...change.sheets },
      drawn: { ...old.drawn, ...change.drawn },
      repaired: { ...old.repaired, ...change.repaired },
    };
    void update({ ...planRef.current, ready }, { ready: change });
  };

  /** Adds to the latest saved list, so a result from your other device isn't overwritten. */
  const addResult = async <K extends "mocks" | "marks">(field: K, entry: NonNullable<Plan[K]>[number]) => {
    const add = (from: Plan) => ({ [field]: [...(from[field] ?? []), entry] }) as Partial<Plan>;
    const local = add(planRef.current);
    planRef.current = { ...planRef.current, ...local };
    setPlan(planRef.current);
    try {
      const latest = await fetchPlan(uid, testId).catch(() => null);
      await savePlanChange(uid, testId, latest ? add(latest) : local);
    } catch {
      setStatus("That result couldn't be saved. Check your connection.");
    }
  };

  /** One AI request's worth of cards from a file, with copied questions checked against it. */
  const askForCards = async (file: VaultFile, sheet: boolean, text: string, known: string[]): Promise<{ cards: CardContent[]; rejected: number }> => {
    const request = () =>
      aiFetch("/api/cards", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gemini-key": geminiKey },
        body: JSON.stringify({ action: "make", count: sheet ? 20 : 8, exact: sheet, style: kind, text }),
        signal: AbortSignal.timeout(65_000),
      });
    let res = await request();
    // Gemini also limits requests per minute, so wait that out once.
    // Cadence's own limit lasts longer than a minute and says when to come back.
    if (res.status === 429 && (await res.clone().json().catch(() => ({}))).code !== "CADENCE_LIMIT") {
      setStatus("Gemini is busy. Trying again in a minute…");
      await new Promise((done) => setTimeout(done, 61_000));
      res = await request();
    }
    const data = (await res.json().catch(() => ({}))) as { cards?: unknown; error?: string };
    if (!res.ok) throw new Error(data.error ?? "The AI didn't answer.");
    // A card whose source line isn't in the file can't be trusted.
    const sent = cleanCards(data.cards, known);
    // A worksheet question that isn't in the worksheet was rewritten or invented.
    const passed = sent.filter((c) => hasSource(c.source, file.text) && (!sheet || inText(c.question, file.text)));
    return { cards: passed, rejected: sent.length - passed.length };
  };
  const sheetOf = (file: VaultFile) => isWorksheet(withSheet(file, planRef.current));

  /** A session or mock exam holds on to cards, so they are only swapped between them. */
  const inUse = () => {
    if (activeRef.current) return true;
    try {
      return Boolean(window.localStorage.getItem(`cadence_mock_${uid}_${testId}`));
    } catch {
      return false;
    }
  };

  /**
   * New cards first, so the old ones survive if the AI fails. `replace` picks which old cards go.
   * "gone" means you left the screen or pressed Stop before anything was changed.
   */
  const remakeFile = async (file: VaultFile, replace: (c: StudyCard) => boolean, alive: () => boolean) => {
    const own = (list: StudyCard[]) => list.filter((c) => c.source_id === file.id);
    const had = own(cardsRef.current).some(replace);
    const staying = own(cardsRef.current).filter((c) => !replace(c)).map((c) => c.question);
    const made: CardContent[] = [];
    let rejected = 0;
    for (let at = 0; at < Math.min(file.text.length, PART * PARTS); at += PART) {
      const part = await askForCards(file, sheetOf(file), file.text.slice(at, at + PART), [...staying, ...made.map((c) => c.question)]);
      made.push(...part.cards);
      rejected += part.rejected;
    }
    while (alive() && inUse()) {
      setStatus("New cards are ready. They swap in when you finish your session or mock exam.");
      await new Promise((done) => setTimeout(done, 1000));
    }
    if (!alive()) return { result: "gone" as const, rejected };
    // Read again, so answers given meanwhile (here or on your other device) aren't lost.
    const old = own(await fetchCards(uid, courseId)).filter(replace);
    // Your other device already remade this file: adding these would make doubles.
    if (had && old.length === 0) return { result: "done" as const, rejected };
    const swap = planSwap(old, made);
    if (!swap) return { result: "kept" as const, rejected };
    const added = await swapCards(uid, courseId, swap, today, file.id);
    const gone = new Set(swap.removed);
    cardsRef.current = [...cardsRef.current.filter((c) => !gone.has(c.id)).map((c) => swap.updated.find((u) => u.id === c.id) ?? c), ...added];
    swap.removed.forEach(onDeleted);
    onChanged(swap.updated);
    onAdded(added);
    await saveCarded(uid, testId, file.id, file.contentHash);
    planRef.current = { ...planRef.current, carded: { ...planRef.current.carded, [file.id]: file.contentHash } };
    return { result: "done" as const, rejected };
  };

  const remake = async (file: VaultFile) => {
    setRemaking("");
    if (!geminiKey) return setStatus("Add your Gemini key on the tutor page to make cards.");
    if (!takeCardCalls(today, partsLeft(file.text.length, 0))) return setStatus("Today's AI limit for cards is used up. Try tomorrow.");
    setStatus(`Remaking cards: ${file.title}`);
    try {
      await onceAcrossTabs(`cadence-cards-${file.id}`, async () => {
        const { result } = await remakeFile(file, (c) => !c.keep, () => mounted.current);
        if (result !== "gone") setStatus(result === "kept" ? "Too few new cards passed the source check, so the old ones are kept." : "");
      });
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "The cards couldn't be remade.");
    }
  };

  const saveRemake = async (state: NonNullable<Plan["remake"]>) => {
    planRef.current = { ...planRef.current, remake: state };
    setPlan(planRef.current);
    await savePlanChange(uid, testId, { remake: state });
  };

  const startRemake = async () => {
    if (!geminiKey) return setStatus("Add your Gemini key on the tutor page to make cards.");
    // Pressing again retries the files whose old cards were kept.
    setWorking(true);
    await saveRemake({ rejected: planRef.current.remake?.rejected ?? 0, skipped: [] }).catch(() => {});
    setRun((n) => n + 1);
  };

  const loadFiles = async () => {
    const result = await fetchClassFiles(uid, courseId);
    if (!result.ok) throw new Error(result.error.message);
    const list = result.value.filter((f) => !f.removed && !/study.?guide/i.test(f.title));
    setFiles(list);
    setSavedSources(new Set(result.value.flatMap((f) => (f.externalSourceId ? [f.externalSourceId] : []))));
    return list;
  };

  useEffect(() => {
    let alive = true;
    stopped.current = false;
    const work = async () => {
      const [saved, materials, list] = await Promise.all([fetchPlan(uid, testId), fetchMaterials(uid, courseId), loadFiles()]);
      if (!alive) return;
      setWorking(true);
      const fromGuide = topicsForTest(materials, testId);
      setGuide(fromGuide);
      setGuideText(materials.filter((m) => m.deadline_ids.includes(testId) && isStudyGuide(m.name)).map((m) => m.text).join("\n"));
      planRef.current = saved ?? { topics: fromGuide, placed: {}, carded: {} };
      setPlan(planRef.current);
      if (new URLSearchParams(window.location.search).has("start")) {
        window.history.replaceState(null, "", window.location.pathname);
        const own = sortFiles(list, planRef.current);
        const first = nextSession(
          withMaterial(planRef.current.topics, own).map((t) => ({ id: t.id, mark: planColour(planRef.current, t, cardsRef.current.filter((c) => c.source_id && own.get(c.source_id) === t.id), today) })),
          planRef.current.done ?? {},
          today,
          testDay,
          dailyMinutes()
        );
        setActive((current) => current ?? first);
      }
      // Keep the topics, unless none were found: a later Sync may find them.
      if (!saved && planRef.current.topics.length > 0) await savePlan(uid, testId, planRef.current);

      // The AI reads every file once: worksheet or notes, and which topic.
      const { topics } = planRef.current;
      const unread = list.filter((f) => needsCheck(f, planRef.current));
      const scope = materials.filter((m) => m.deadline_ids.includes(testId) && isStudyGuide(m.name)).map((m) => m.text).join("\n");
      if (geminiKey && topics.length > 0) {
        for (let start = 0; start < unread.length; start += AI_BATCH) {
          if (stopped.current || !takeCardCalls(today, 1, nearest ? DAILY_CARD_CALLS : LATER_TEST_CALLS)) break;
          setStatus(`Checking files ${start + 1} to ${Math.min(start + AI_BATCH, unread.length)} of ${unread.length}…`);
          const batch = unread.slice(start, start + AI_BATCH);
          try {
            const found = await readWithAi(geminiKey, topics, batch, scope);
            if (!alive) return;
            const ai = Object.fromEntries(
              batch.flatMap((f) => (found[f.id] ? [[f.id, { ...found[f.id], v: verdictVersion(f, topics), guided: true }]] : []))
            );
            await update({ ...planRef.current, ai: { ...planRef.current.ai, ...ai } }, { ai });
          } catch {
            // The rest are checked next visit. Card making still goes ahead.
            break;
          }
          if (!alive) return;
        }
        setStatus("");
      }

      const where = sortFiles(list, planRef.current);
      const todo = list.flatMap((file) => {
        const has = cardsRef.current.some((c) => c.source_id === file.id);
        const from = where.get(file.id) ? cardStart(planRef.current.carded[file.id], file.contentHash, has) : null;
        return from === null ? [] : [{ file, from }];
      });
      if (todo.length > 0 && !geminiKey) return setStatus("Add your Gemini key on the tutor page to make cards.");
      // The topic you're about to study goes first.
      const first = nextSession(
        withMaterial(planRef.current.topics, where).map((t) => ({ id: t.id, mark: null })),
        planRef.current.done ?? {},
        today,
        testDay
      )?.topicId;
      todo.sort((a, b) => Number(where.get(b.file.id) === first) - Number(where.get(a.file.id) === first));
      const limitReached = () =>
        setStatus(
          nearest
            ? `Card making has used today's ${DAILY_CARD_CALLS} AI requests. It carries on tomorrow when you open this test.`
            : "The rest of today's AI requests are kept for your nearest test."
        );
      // One file the AI can't handle mustn't stop the others. A limit, a bad key or two failures in a row do.
      const failed: string[] = [];
      let inRow = 0;
      const attempt = async (title: string, job: () => Promise<unknown>) => {
        try {
          await job();
          inRow = 0;
        } catch (err) {
          inRow += 1;
          if (inRow >= 2 || (err instanceof Error && /limit|key/i.test(err.message))) throw err;
          failed.push(title);
        }
      };
      const finish = () =>
        setStatus(failed.length ? `No cards could be made from: ${failed.join("; ")}. Tap Continue to try again.` : "");
      for (const [i, { file, from }] of todo.entries()) {
        if (!alive || stopped.current) return setStatus("");
        if (!takeCardCalls(today, partsLeft(file.text.length, from), nearest ? DAILY_CARD_CALLS : LATER_TEST_CALLS)) {
          return limitReached();
        }
        setStatus(`Making cards ${i + 1} of ${todo.length}: ${file.title}`);
        await attempt(file.title, () => onceAcrossTabs(`cadence-cards-${file.id}`, async () => {
          // Another tab may have finished this file since the list was made.
          const latest = (await fetchPlan(uid, testId))?.carded[file.id];
          if (latest === file.contentHash) return;
          await makeFileCards(
            file,
            latest?.startsWith(`${file.contentHash}#`) ? Number(latest.split("#")[1]) : from,
            async (text) => {
              const { cards: part } = await askForCards(file, sheetOf(file), text, cardsRef.current.map((c) => c.question));
              const added = part.length > 0 ? await addCards(uid, courseId, part, today, file.id) : [];
              cardsRef.current = [...cardsRef.current, ...added];
              onAdded(added);
            },
            async (progress) => {
              await saveCarded(uid, testId, file.id, progress);
              planRef.current = { ...planRef.current, carded: { ...planRef.current.carded, [file.id]: progress } };
            }
          );
        }));
        if (!alive) return;
      }

      // Remaking unchecked cards comes after files that have no cards at all.
      const asked = planRef.current.remake;
      if (asked) {
        const redo = list.filter(
          (f) => where.get(f.id) && !asked.skipped.includes(f.id) && cardsRef.current.some((c) => c.source_id === f.id && isUnchecked(c))
        );
        if (redo.length > 0 && !geminiKey) return setStatus("Add your Gemini key on the tutor page to make cards.");
        for (const [i, file] of redo.entries()) {
          if (!alive || stopped.current) return setStatus("");
          if (!takeCardCalls(today, partsLeft(file.text.length, 0), nearest ? DAILY_CARD_CALLS : LATER_TEST_CALLS)) return limitReached();
          setStatus(`Remaking unchecked cards ${i + 1} of ${redo.length}: ${file.title}`);
          await attempt(file.title, () => onceAcrossTabs(`cadence-cards-${file.id}`, async () => {
            const { result, rejected } = await remakeFile(file, isUnchecked, () => alive && !stopped.current);
            const before = planRef.current.remake ?? asked;
            await saveRemake({
              rejected: before.rejected + rejected,
              skipped: result === "kept" ? [...before.skipped, file.id] : before.skipped,
            });
          }));
          if (!alive) return;
        }
      }
      finish();
    };
    work()
      .catch((err: unknown) => {
        if (alive) setStatus(`${err instanceof Error ? err.message : "Something went wrong."} Your saved cards still work.`);
      })
      .finally(() => {
        if (alive) setWorking(false);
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
    await place(Object.fromEntries(added.map((f) => [f.id, topic.id])));
    setPasted((p) => ({ ...p, [topic.id]: "" }));
    setRun((n) => n + 1);
  };

  if (!plan) {
    return (
      <div className="space-y-2">
        <p role="status" className="text-sm text-zinc-400">{status}</p>
        {status.endsWith("still work.") && (
          <button className={BUTTON} onClick={() => { setStatus("Loading your topics…"); setRun((n) => n + 1); }}>Try again</button>
        )}
      </div>
    );
  }

  const groups = [...plan.topics, { id: "", name: "Needs a topic: check these" }];

  const cardsIn = (topicId: string) => cards.filter((c) => c.source_id && where.get(c.source_id) === topicId);
  /** Everything but the questions held back for a mock. */
  const openIn = (topicId: string) => cardsIn(topicId).filter((c) => !c.unseen);
  const done = plan.done ?? {};
  const empty = plan.topics.filter((t) => !files.some((f) => where.get(f.id) === t.id));
  const upcoming = nextSession(
    withMaterial(plan.topics, where).map((t) => ({ id: t.id, mark: planColour(plan, t, cardsIn(t.id), today) })),
    done,
    today,
    testDay,
    dailyMinutes(),
    kind
  );
  const nameOf = (id: string) => plan.topics.find((t) => t.id === id)?.name ?? "";
  const studiedToday = Object.values(done).includes(today);
  const notStarted = plan.topics.filter((t) => !done[t.id]).length;

  const isSheet = (f: VaultFile) => isWorksheet(withSheet(f, plan));
  const waiting = files.filter((f) => needsCheck(f, plan)).length;

  // The saved list is yours, so a guide the teacher updated only offers its new topics.
  const have = new Set(plan.topics.map((t) => t.name.toLowerCase()));
  const newTopics = guide.filter((t) => !have.has(t.name.toLowerCase()));
  // Cards are never replaced by themselves, so say when a file moved on without them.
  const isStale = (f: VaultFile) => {
    const from = plan.carded[f.id];
    return Boolean(from) && !from.startsWith(f.contentHash) && cards.some((c) => c.source_id === f.id);
  };
  const stale = files.filter(isStale);
  const sorted = files.filter((f) => where.get(f.id));
  const ready = sorted.filter((f) => cards.some((c) => c.source_id === f.id)).length;
  const testCards = [...plan.topics.flatMap((t) => cardsIn(t.id)), ...cards.filter((c) => !c.source_id)];
  const unanswered = testCards.filter((c) => !c.last).length;
  const unstudied = plan.topics.filter((t) => !plan.done?.[t.id]).length;
  const daysLeft = Math.round((Date.parse(testDay) - Date.parse(today)) / 86_400_000) - FINAL_DAYS;
  const perDay = Math.ceil(unstudied / Math.max(1, daysLeft));

  // Unchecked cards can only be remade from a file that is still here and in a topic.
  const redoable = new Set(sorted.map((f) => f.id));
  const unchecked = cards.filter((c) => isUnchecked(c) && redoable.has(c.source_id ?? ""));
  const uncheckedFiles = new Set(unchecked.map((c) => c.source_id));
  const skippedFiles = (plan.remake?.skipped ?? []).filter((id) => uncheckedFiles.has(id)).length;
  const cantRemake = cards.filter((c) => !c.source && !c.keep && !redoable.has(c.source_id ?? "")).length;

  if (active) {
    return (
      <Session
        uid={uid}
        today={today}
        session={active}
        testDay={testDay}
        storageKey={sessionKey}
        topic={nameOf(active.topicId)}
        files={files
          .filter((f) => (active.final && EXAM_DRILL[active.kind ?? "general"] ? where.get(f.id) : where.get(f.id) === active.topicId))
          .map((f) => withSheet(f, plan))}
        topicCards={openIn(active.topicId)}
        // Cards you made by hand belong to no file, so they join mixed practice.
        testCards={testCards.filter((c) => !c.unseen)}
        reviewCards={plan.topics.filter((t) => t.id !== active.topicId && plan.done?.[t.id]).flatMap((t) => openIn(t.id))}
        onChanged={onChanged}
        onDeleted={onDeleted}
        onClose={() => {
          forgetSession(sessionKey);
          setActive(null);
        }}
        onRate={(mark) => {
          const id = active.topicId;
          void changeTopics((topics) => topics.map((t) => (t.id === id ? { ...t, rated: { mark, day: today } } : t)), { [id]: today });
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
          {empty.length > 0 && (
            <p className="text-xs text-amber-200">No files yet for: {empty.map((t) => t.name).join("; ")}. Check Files and topics.</p>
          )}
          <button className={`${BUTTON} w-full`} onClick={() => setActive(upcoming)}>
            {studiedToday ? "Do another session" : "Start session"} ({upcoming.steps.reduce((sum, s) => sum + s.minutes, 0)} min)
          </button>
        </div>
      )}
      {status && (
        <div role="status" className="flex items-center gap-2 text-xs text-amber-200">
          <span className="flex-1">{status}</span>
          {working ? (
            <button className={BUTTON} onClick={() => { stopped.current = true; }}>Stop</button>
          ) : (
            <button className={BUTTON} onClick={() => setRun((n) => n + 1)}>Continue</button>
          )}
        </div>
      )}
      <details className="space-y-3">
        <summary className="text-sm text-zinc-300">
          Files and topics{missing > 0 ? ` (${missing} missing)` : ""}
        </summary>
      <MissingFiles
        uid={uid}
        courseId={courseId}
        savedSources={savedSources}
        onAdded={() => setRun((n) => n + 1)}
      />
      {waiting > 0 && plan.topics.length > 0 && (
        <p className="text-xs text-zinc-400">{waiting} files are still waiting for the AI to check them.</p>
      )}
      {newTopics.length > 0 && (
        <div className={BOX}>
          <p className="text-sm text-amber-200">Your study guide has topics that aren’t here: {newTopics.map((t) => t.name).join("; ")}</p>
          <button
            className={BUTTON}
            onClick={() => {
              const added = newTopics.map((t, i) => ({ id: `g${Date.now()}_${i}`, name: t.name }));
              void changeTopics((topics) => [...topics, ...added.filter((a) => !topics.some((t) => t.name === a.name))]);
              setRun((n) => n + 1);
            }}
          >
            Add them
          </button>
        </div>
      )}
      {plan.topics.length === 0 && <p className="text-sm text-zinc-400">No topics found in this test’s study guide. Add them below.</p>}
      {groups.map((topic) => {
        // Worksheets first, then notes.
        const own = files
          .filter((f) => where.get(f.id) === topic.id)
          .sort((a, b) => Number(isSheet(b)) - Number(isSheet(a)));
        if (topic.id === "" && own.length === 0) return null;
        const topicCards = cards.filter((c) => own.some((f) => f.id === c.source_id));
        const count = topicCards.length;
        const chosen = "mark" in topic ? topic.mark : undefined;
        const mark = topic.id && "name" in topic ? planColour(plan, topic as Plan["topics"][number], topicCards, today) : null;
        const setMark = (value: TopicMark | null) =>
          void editTopic(topic.id, (t) => (value ? { ...t, mark: value } : { id: t.id, name: t.name, ...(t.rated ? { rated: t.rated } : {}) }));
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
                    if (name && name !== topic.name) void editTopic(topic.id, (t) => ({ ...t, name }));
                  }}
                />
                <button
                  className={BUTTON}
                  onClick={() => {
                    if (removing !== topic.id) return setRemoving(topic.id);
                    void changeTopics((topics) => topics.filter((t) => t.id !== topic.id));
                  }}
                >
                  {removing === topic.id ? "Tap again to remove" : "Remove"}
                </button>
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
            {own.map((f, i) => (
              <div key={f.id} className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                {(i === 0 || isSheet(f) !== isSheet(own[i - 1])) && (
                  <p className="w-full font-medium text-zinc-400">
                    {isSheet(f) ? "Worksheets: practice questions and tests" : "Notes: learn the topic, then practise"}
                  </p>
                )}
                <span className="min-w-0 flex-1 truncate" title={f.title}>{f.title}</span>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={isWorksheet(withSheet(f, plan))}
                    onChange={(e) => {
                      const sheets = { [f.id]: e.target.checked };
                      void update({ ...planRef.current, sheets: { ...planRef.current.sheets, ...sheets } }, { sheets });
                    }}
                  />
                  Worksheet
                </label>
                {(cards.some((c) => c.source_id === f.id) || plan.carded[f.id] === f.contentHash) && (
                  <button className={BUTTON} onClick={() => (remaking === f.id ? void remake(f) : setRemaking(f.id))}>
                    {remaking === f.id ? "Tap again: replaces its cards" : cards.some((c) => c.source_id === f.id) ? "Remake cards" : "Make cards again"}
                  </button>
                )}
                <select
                  aria-label={`Topic for ${f.title}`}
                  className="max-w-32 rounded border border-[#27272A] bg-[#09090B] p-1"
                  value={topic.id}
                  onChange={(e) => void place({ [f.id]: e.target.value })}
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
            const added = { id: `u${Date.now()}`, name: newTopic.trim() };
            void changeTopics((topics) => [...topics.filter((t) => t.id !== added.id), added]);
            setNewTopic("");
          }}
        >
          Add
        </button>
      </div>
      </details>
      <details className="space-y-3" open={inMock || undefined}>
        <summary className="text-sm text-zinc-300">Test tools: mock exam, marks, Ready check</summary>
      <label className="flex items-center gap-2 text-xs text-zinc-400">
        How you study this class
        <select
          aria-label="Study style"
          className="min-w-0 flex-1 rounded-lg border border-[#27272A] bg-[#09090B] p-2 text-zinc-200"
          value={kind}
          onChange={(e) => setStyle(uid, courseId, e.target.value as Kind)}
        >
          {Object.entries(GUIDES).map(([id, g]) => (
            <option key={id} value={id}>{g.label}</option>
          ))}
        </select>
      </label>
      {perDay > 1 && (
        <p className="text-xs text-amber-200">
          {unstudied} topics not studied yet. Do {perDay} sessions a day to cover them before the last {FINAL_DAYS} days.
        </p>
      )}
      {plan.topics.length > 0 && (
        <>
          <MockExam
            uid={uid}
            storageKey={`cadence_mock_${uid}_${testId}`}
            today={today}
            testDay={testDay}
            topics={plan.topics.map((t) => ({ id: t.id, name: t.name, cards: cardsIn(t.id) }))}
            sheetIds={new Set(files.filter((f) => isWorksheet(withSheet(f, plan))).map((f) => f.id))}
            history={plan.mocks ?? []}
            geminiKey={geminiKey}
            onResult={(result) => void addResult("mocks", result)}
            onChanged={onChanged}
          />
          <ExamTools
            today={today}
            guide={guideText}
            topics={plan.topics.map((t) => ({
              id: t.id,
              name: t.name,
              cards: cardsIn(t.id),
              texts: files.filter((f) => where.get(f.id) === t.id).map((f) => f.text),
            }))}
            marks={plan.marks ?? []}
            onMark={(mark) => void addResult("marks", mark)}
          />
          <ReadyCheck
            uid={uid}
            today={today}
            testDay={testDay}
            topics={plan.topics.map((t) => ({
              id: t.id,
              name: t.name,
              cards: openIn(t.id),
              files: files
                .filter((f) => where.get(f.id) === t.id)
                .map((f) => ({
                  id: f.id,
                  title: f.title,
                  worksheet: isSheet(f),
                  url: driveUrl(f.externalSourceId),
                })),
            }))}
            mocks={plan.mocks ?? []}
            state={plan.ready ?? {}}
            onSave={saveReady}
            onAsked={(card) => {
              const asked = { ...card, misses: 0 };
              onChanged([asked]);
              saveCard(uid, asked).catch(() => setStatus("That couldn't be saved. Check your connection."));
            }}
            onDeleted={onDeleted}
          />
        </>
      )}
      {sorted.length > 0 && (
        <p className="text-xs text-zinc-300">
          Cards ready for {ready} of {sorted.length} files. {unanswered} of {testCards.length} cards never answered.
        </p>
      )}
      {(unchecked.length > 0 || plan.remake) && (
        <div className={BOX}>
          <p className="text-xs text-zinc-300">
            Unchecked cards left: {unchecked.length} (in {uncheckedFiles.size} files).
            {plan.remake ? ` New cards rejected by the source check: ${plan.remake.rejected}.` : ""}
          </p>
          {skippedFiles > 0 && (
            <p className="text-xs text-amber-200">{skippedFiles} files kept their old cards because too few new ones passed.</p>
          )}
          {unchecked.length > 0 && (
            <>
              <p className="text-xs text-zinc-400">
                Edited a card before this update? Open All cards below and tap Save on it first, so it is kept.
              </p>
              <button className={`${BUTTON} w-full`} disabled={working} onClick={() => void startRemake()}>
                Remake all unchecked cards
              </button>
            </>
          )}
        </div>
      )}
      {cantRemake > 0 && (
        <p className="text-xs text-zinc-400">
          {cantRemake} other unchecked cards can’t be remade here (pasted notes, photos, or a file that is gone or not in this test). Check them by hand.
        </p>
      )}
      {stale.length > 0 && (
        <p className="text-xs text-amber-200">
          Changed since their cards were made: {stale.map((f) => f.title).join("; ")}. Open Files and topics and tap Remake cards.
        </p>
      )}
      </details>
    </div>
  );
}
