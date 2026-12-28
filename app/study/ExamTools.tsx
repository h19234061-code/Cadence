"use client";

import { useState } from "react";
import type { StudyCard } from "@/lib/cards";
import { guidePoints, pointStatus, type PointStatus } from "@/lib/coverage";
import type { RealMark } from "@/lib/testPlan";

const BUTTON = "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B] disabled:opacity-40";
const BOX = "space-y-2 rounded-xl border border-[#27272A] bg-[#111114] p-4";
const INPUT = "rounded-lg border border-[#27272A] bg-[#09090B] p-2 text-xs text-zinc-100";
const DOT: Record<PointStatus, string> = { "no material": "⚪", "not practised": "🔴", shaky: "🟡", solid: "🟢" };

interface Props {
  today: string;
  guide: string;
  topics: Array<{ id: string; name: string; cards: StudyCard[]; texts: string[] }>;
  marks: RealMark[];
  onMark: (mark: RealMark) => void;
}

/** The exam coverage checklist and your real marks. */
export default function ExamTools({ today, guide, topics, marks, onMark }: Props) {
  const [name, setName] = useState("");
  const [score, setScore] = useState("");
  const [outOf, setOutOf] = useState("");
  const [topicId, setTopicId] = useState("");

  const points = guidePoints(guide, topics);
  const rows = topics.map((t) => ({
    ...t,
    points: points.get(t.id)!.map((point) => ({ point, status: pointStatus(point, t.texts, t.cards) })),
  }));
  const total = rows.reduce((sum, t) => sum + t.points.length, 0);
  const solid = rows.reduce((sum, t) => sum + t.points.filter((p) => p.status === "solid").length, 0);
  const valid = name.trim() && Number(outOf) > 0 && score !== "" && Number(score) >= 0 && Number(score) <= Number(outOf);

  return (
    <>
      <details className={BOX}>
        <summary className="text-sm text-white">Exam coverage: {solid} of {total} solid</summary>
        <p className="text-xs text-zinc-400">
          Matched by words, so check any that look wrong. ⚪ no material, 🔴 not practised, 🟡 shaky, 🟢 solid.
        </p>
        {rows.map((t) => (
          <div key={t.id}>
            <p className="text-sm text-zinc-100">{t.name}</p>
            {t.points.map((p, i) => (
              <p key={i} className="text-xs text-zinc-300">
                {DOT[p.status]} {p.point} <span className="text-zinc-500">({p.status})</span>
              </p>
            ))}
          </div>
        ))}
      </details>
      <details className={BOX}>
        <summary className="text-sm text-white">Real marks ({marks.length})</summary>
        <p className="text-xs text-zinc-400">A mark under 85% moves that topic up until you rate it Well on a later day.</p>
        {marks.map((m, i) => (
          <p key={i} className="text-xs text-zinc-300">
            {m.day}: {m.name} {m.score}/{m.outOf} ({topics.find((t) => t.id === m.topicId)?.name ?? "whole test"})
          </p>
        ))}
        <div className="flex flex-wrap gap-2">
          <input aria-label="Quiz name" placeholder="Quiz name" className={INPUT} value={name} onChange={(e) => setName(e.target.value)} />
          <input aria-label="Score" placeholder="Score" type="number" min="0" className={`${INPUT} w-20`} value={score} onChange={(e) => setScore(e.target.value)} />
          <input aria-label="Out of" placeholder="Out of" type="number" min="1" className={`${INPUT} w-20`} value={outOf} onChange={(e) => setOutOf(e.target.value)} />
          <select aria-label="Topic of the mark" className={`${INPUT} min-w-0`} value={topicId} onChange={(e) => setTopicId(e.target.value)}>
            <option value="">Whole test</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <button
            className={BUTTON}
            disabled={!valid}
            onClick={() => {
              onMark({ day: today, name: name.trim(), score: Number(score), outOf: Number(outOf), topicId });
              setName("");
              setScore("");
              setOutOf("");
            }}
          >
            Add mark
          </button>
        </div>
      </details>
    </>
  );
}
