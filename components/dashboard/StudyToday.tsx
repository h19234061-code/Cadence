"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { readSession } from "@/app/study/Session";
import { useDailyMinutes } from "@/components/dashboard/TimeLimit";
import { fetchClassFiles } from "@/features/vault/repository";
import type { VaultFile } from "@/features/vault/types";
import { type StudyCard } from "@/lib/cards";
import { fetchCards } from "@/lib/cardStore";
import type { DeadlineRecord } from "@/lib/firestore";
import { driveUrl, extraTask } from "@/lib/ready";
import { fetchMaterials } from "@/lib/materials";
import { isWorksheet, nextSession, readingNotes, type Session, type Step } from "@/lib/session";
import { useKind } from "@/lib/studyStyle";
import { EXAM_DRILL, GUIDES } from "@/lib/subjects";
import { reminderFile } from "@/lib/reminder";
import { fetchPlan, planColour, sortFiles, topicsForTest, upcomingTests, withMaterial, withSheet, type TestPlan } from "@/lib/testPlan";

const HOW: Record<Step, [string, string]> = {
  lesson: ["Read your notes", "Read one part at a time."],
  recall: ["Write what you remember", "With the notes hidden, then compare."],
  review: ["Warm up on earlier topics", "A few cards from topics you’ve done."],
  cards: ["Answer cards", "Type each answer before you look."],
  practice: ["Practise", "Solve worksheet questions without the answers."],
  mixed: ["Timed mixed practice", "Questions from every topic, against the clock."],
  rate: ["Rate yourself", "This decides what comes back sooner."],
};

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const names = (files: VaultFile[]) =>
  files.slice(0, 3).map((f) => f.title).join(", ") + (files.length > 3 ? ` and ${files.length - 3} more` : "");

/** What each step holds today, counted the way the study screen picks it. */
function details(session: Session, { plan, files, cards: every }: Loaded, savedPart: number): Record<Step, string> {
  const cards = every.filter((c) => !c.unseen);
  const where = sortFiles(files, plan);
  const marked = files.map((f) => withSheet(f, plan));
  const drill = session.final && EXAM_DRILL[session.kind ?? "general"];
  const mine = marked.filter((f) => where.get(f.id) === session.topicId);
  const shown = drill ? marked.filter((f) => where.get(f.id)) : mine;
  const of = (topicId: string) => cards.filter((c) => c.source_id && where.get(c.source_id) === topicId);
  const all = [...plan.topics.flatMap((t) => of(t.id)), ...cards.filter((c) => !c.source_id)];
  const earlier = plan.topics.filter((t) => t.id !== session.topicId && plan.done?.[t.id]).flatMap((t) => of(t.id));
  const sheets = shown.filter(isWorksheet);
  const own = of(session.topicId);
  const fromSheets = (drill ? all : own).filter((c) => sheets.some((f) => f.id === c.source_id));
  const fromNotes = own.filter((c) => !fromSheets.includes(c));
  const answer = (fromNotes.length || own.length);
  const { pages, empty } = readingNotes(mine);
  const notes = mine.filter((f) => !isWorksheet(f));
  return {
    lesson: empty ? "No notes for this topic yet." : `Part ${Math.min(savedPart, pages.length - 1) + 1} of ${pages.length}: ${names(notes)}`,
    recall: empty ? "Everything you know about this topic." : `Check it against: ${names(notes)}`,
    review: earlier.length ? count(Math.min(8, earlier.length), "card") : "No earlier cards yet.",
    cards: answer ? count(Math.min(10, answer), "card") : "No cards yet.",
    practice: fromSheets.length
      ? `${count(Math.min(10, fromSheets.length), "question")} from: ${names(sheets)}`
      : sheets.length ? `Worksheets: ${names(sheets)}` : "No worksheet for this topic. Add one to get questions.",
    mixed: all.length ? count(Math.min(30, all.length), "card") : "No cards yet.",
    rate: "One tap.",
  };
}

function savedNumber(key: string): number {
  try {
    return Number(window.localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

interface Loaded {
  key: string;
  plan: TestPlan;
  files: VaultFile[];
  cards: StudyCard[];
}

interface Props {
  uid: string;
  today: string;
  deadlines: DeadlineRecord[];
  /** Changes after a Sync, so new topics and files show up. */
  lastSynced: string | null;
  courses?: Array<{ id: string; name: string }>;
}

/** The one session to do today, the same one the test screen starts. No AI. */
export function StudyToday({ uid, today, deadlines, lastSynced, courses = [] }: Props) {
  const test = today ? upcomingTests(deadlines, today)[0] : undefined;
  const testId = test?.id;
  const courseId = test?.course_id;
  const key = `${uid}|${testId}`;
  const limit = useDailyMinutes();
  const kind = useKind(uid, courseId ?? "", courses.find((c) => c.id === courseId)?.name ?? "");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    if (!testId || !courseId) return;
    let alive = true;
    let fresh = false;
    const load = async (cached: boolean) => {
      const [saved, materials, result, cards] = await Promise.all([
        fetchPlan(uid, testId, cached),
        fetchMaterials(uid, courseId, cached),
        fetchClassFiles(uid, courseId, cached),
        fetchCards(uid, courseId, cached),
      ]);
      if (!result.ok) throw new Error(result.error.message);
      // An empty saved copy would only show "no topics", and an older one mustn't replace the server's.
      if (!alive || (cached && (fresh || !saved || result.value.length === 0))) return;
      fresh = fresh || !cached;
      const plan = saved ?? { topics: topicsForTest(materials, testId), placed: {}, carded: {} };
      const files = result.value.filter((f) => !f.removed && !/study.?guide/i.test(f.title));
      setFailed("");
      setLoaded({ key: `${uid}|${testId}`, plan, files, cards });
    };
    // This device's copy shows at once; the server's replaces it when it arrives.
    void load(true).catch(() => {});
    load(false).catch(() => {
      if (alive) setFailed(`${uid}|${testId}`);
    });
    return () => {
      alive = false;
    };
  }, [uid, testId, courseId, lastSynced]);

  if (!test) {
    return (
      <Box title="Study today">
        <p className="text-sm text-zinc-400">No test with a date is coming up. Sync, or add one below.</p>
      </Box>
    );
  }

  const data = loaded?.key === key ? loaded : null;
  let body = <p className="text-sm text-zinc-400">{failed === key ? "Couldn’t load today’s plan. Check your connection." : "Working out what to study…"}</p>;

  if (data) {
    const { plan, files, cards } = data;
    const where = sortFiles(files, plan);
    const done = plan.done ?? {};
    const sessionKey = `cadence_session_${uid}_${test.id}`;
    const saved = readSession(sessionKey, today);
    const resume = saved?.session;
    const session =
      resume ??
      nextSession(
        withMaterial(plan.topics, where).map((t) => ({
          id: t.id,
          mark: planColour(plan, t, cards.filter((c) => c.source_id && where.get(c.source_id) === t.id), today),
        })),
        done,
        today,
        test.due_date,
        limit,
        kind
      );
    const studied = !resume && Object.values(done).includes(today);
    const noCards = !session?.final && !cards.some((c) => c.source_id && where.get(c.source_id) === session?.topicId);
    // Only topics you've started (all of them in the final days), today's first.
    const marked = files.map((f) => withSheet(f, plan));
    const task =
      session &&
      extraTask(
        plan.topics
          .filter((t) => t.id === session.topicId || session.final || done[t.id])
          .sort((a, b) => Number(b.id === session.topicId) - Number(a.id === session.topicId))
          .map((t) => ({
            id: t.id,
            name: t.name,
            cards: cards.filter((c) => !c.unseen && c.source_id && where.get(c.source_id) === t.id),
            sheets: marked
              .filter((f) => where.get(f.id) === t.id && isWorksheet(f))
              .map((f) => ({ id: f.id, title: f.title, url: driveUrl(f.externalSourceId) })),
          })),
        plan.mocks ?? [],
        plan.ready ?? {},
        today,
        test.due_date
      );
    const what = session && details(session, data, savedNumber(`cadence_read_${sessionKey}_${session.topicId}`));
    body = !session || !what ? (
      <>
        <p className="text-sm text-zinc-400">This test has no topics yet.</p>
        <Link href="/study" className="text-sm text-white underline">Add its topics</Link>
      </>
    ) : (
      <>
        <p className="text-base text-white">
          {studied ? "Done for today. If you have time: " : ""}
          {plan.topics.find((t) => t.id === session.topicId)?.name}
        </p>
        <p className="text-sm text-zinc-300">
          {count(session.steps.length, "part")}, about {session.steps.reduce((sum, s) => sum + s.minutes, 0)} minutes
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-200">
          {session.steps.map((s, i) => (
            <li key={s.step}>
              {HOW[s.step][0]} ({s.minutes} min){saved && i < saved.at ? " ✓" : ""}
              <span className="block break-words text-xs text-zinc-200">{what[s.step]}</span>
              <span className="block text-xs text-zinc-400">{(session.final && s.step === "practice" && EXAM_DRILL[session.kind ?? "general"]) || (s.step !== "review" && s.step !== "mixed" && s.step !== "rate" && GUIDES[session.kind ?? "general"].how[s.step]) || HOW[s.step][1]}</span>
            </li>
          ))}
        </ol>
        {noCards && <p className="text-xs text-amber-200">This topic has no cards yet. Opening the test starts making them.</p>}
        <Link href="/study?start=1" className="block rounded-lg bg-white px-4 py-2 text-center text-sm font-medium text-black">
          {resume ? "Continue session" : studied ? "Do another session" : "Start session"}
        </Link>
        {task && (
          <div className="space-y-1 border-t border-[#27272A] pt-3">
            <p className="break-words text-sm text-white">Then: {task.title} (about {task.minutes} min)</p>
            <p className="text-xs text-zinc-400">{task.how}</p>
            <p className="flex gap-3 text-xs text-zinc-200">
              <Link href="/study" className="underline">Open your test</Link>
              {task.url && <a href={task.url} target="_blank" rel="noreferrer" className="underline">Open the worksheet</a>}
            </p>
            {task.more > 0 && <p className="text-xs text-zinc-400">{task.more} more after this.</p>}
          </div>
        )}
      </>
    );
  }

  return (
    <Box title="Study today">
      <p className="text-xs text-zinc-400">
        {test.title}, {test.due_date}
      </p>
      {body}
      {data && data.cards.some((c) => c.mistake) && (
        <Link href="/study" className="block text-xs text-amber-200 underline">
          {count(data.cards.filter((c) => c.mistake).length, "mistake")} to redo
        </Link>
      )}
      <Reminder today={today} testDay={test.due_date} title={test.title} />
    </Box>
  );
}

function Reminder({ today, testDay, title }: { today: string; testDay: string; title: string }) {
  const [time, setTime] = useState("17:00");
  const download = () => {
    const url = URL.createObjectURL(new Blob([reminderFile(time, today, testDay, title)], { type: "text/calendar" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "cadence-reminder.ics";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
      Daily reminder at
      <input
        type="time"
        aria-label="Reminder time"
        className="rounded-lg border border-[#27272A] bg-[#09090B] p-1 text-zinc-100"
        value={time}
        onChange={(e) => setTime(e.target.value)}
      />
      <button className="rounded-lg border border-[#27272A] px-3 py-1 text-zinc-200" disabled={!time} onClick={download}>
        Add to my calendar
      </button>
    </div>
  );
}

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-[#27272A] bg-[#111114] p-4">
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      {children}
    </section>
  );
}
