"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { readSession } from "@/app/study/Session";
import { useDailyMinutes } from "@/components/dashboard/TimeLimit";
import { fetchClassFiles } from "@/features/vault/repository";
import { topicColour, type StudyCard } from "@/lib/cards";
import { fetchCards } from "@/lib/cardStore";
import type { DeadlineRecord } from "@/lib/firestore";
import { fetchMaterials } from "@/lib/materials";
import { nextSession, type Step } from "@/lib/session";
import { useKind } from "@/lib/studyStyle";
import { EXAM_DRILL, GUIDES } from "@/lib/subjects";
import { fetchPlan, sortFiles, topicsForTest, upcomingTests, type TestPlan } from "@/lib/testPlan";

const HOW: Record<Step, [string, string]> = {
  lesson: ["Read your notes", "Read one part at a time."],
  recall: ["Write what you remember", "With the notes hidden, then compare."],
  review: ["Warm up on earlier topics", "A few cards from topics you’ve done."],
  cards: ["Answer cards", "Type each answer before you look."],
  practice: ["Practise", "Solve worksheet questions without the answers."],
  mixed: ["Timed mixed practice", "Questions from every topic, against the clock."],
  rate: ["Rate yourself", "This decides what comes back sooner."],
};

interface Loaded {
  key: string;
  plan: TestPlan;
  files: Array<{ id: string; title: string; text: string }>;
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
    const resume = readSession(`cadence_session_${uid}_${test.id}`, today)?.session;
    const session =
      resume ??
      nextSession(
        plan.topics.map((t) => ({
          id: t.id,
          mark: topicColour(t, cards.filter((c) => c.source_id && where.get(c.source_id) === t.id), today),
        })),
        done,
        today,
        test.due_date,
        limit,
        kind
      );
    const studied = !resume && Object.values(done).includes(today);
    const noCards = !session?.final && !cards.some((c) => c.source_id && where.get(c.source_id) === session?.topicId);
    body = !session ? (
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
        <p className="text-sm text-zinc-300">About {session.steps.reduce((sum, s) => sum + s.minutes, 0)} minutes</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-zinc-200">
          {session.steps.map((s) => (
            <li key={s.step}>
              {HOW[s.step][0]} ({s.minutes} min)
              <span className="block text-xs text-zinc-400">{(session.final && s.step === "practice" && EXAM_DRILL[session.kind ?? "general"]) || (s.step !== "review" && s.step !== "mixed" && s.step !== "rate" && GUIDES[session.kind ?? "general"].how[s.step]) || HOW[s.step][1]}</span>
            </li>
          ))}
        </ol>
        {noCards && <p className="text-xs text-amber-200">This topic has no cards yet. Opening the test starts making them.</p>}
        <Link href="/study?start=1" className="block rounded-lg bg-white px-4 py-2 text-center text-sm font-medium text-black">
          {resume ? "Continue session" : studied ? "Do another session" : "Start session"}
        </Link>
      </>
    );
  }

  return (
    <Box title="Study today">
      <p className="text-xs text-zinc-400">
        {test.title}, {test.due_date}
      </p>
      {body}
    </Box>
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
