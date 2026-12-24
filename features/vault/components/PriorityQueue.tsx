"use client";

import { useCallback, useEffect, useState } from "react";
import { friendlyError } from "@/lib/friendlyError";
import type { DeadlineType } from "@/lib/scheduler";
import { fetchDeadlinesLite, type DeadlineLite } from "@/lib/tutorContext";
import { isReviewDue } from "../spacing";
import { buildQueue, KIND_FROM_DEADLINE, type QueueItem } from "../priority";
import { UNASSIGNED, type VaultFile } from "../types";
import { FIELD, pill } from "./QuickPaste";
import { RetryToast, type Failure } from "./RetryToast";

const DRILL_MINUTES = 10;
const isType = (value: string): value is DeadlineType => value in KIND_FROM_DEADLINE;

interface Props {
  uid: string;
  files: VaultFile[];
  courses: Array<{ id: string; name: string }>;
  onDrill: (target: { classId: string; topicSlug: string }) => void;
}

export function PriorityQueue({ uid, files, courses, onDrill }: Props) {
  const [deadlines, setDeadlines] = useState<DeadlineLite[]>([]);
  const [budget, setBudget] = useState(60);
  const [failure, setFailure] = useState<Failure | null>(null);

  const load = useCallback(async function reload(): Promise<void> {
    try {
      setDeadlines(await fetchDeadlinesLite(uid));
      setFailure(null);
    } catch (err) {
      setFailure({ action: "Loading deadlines", reason: friendlyError(err, "Couldn't load."), retry: () => void reload() });
    }
  }, [uid]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const topics = new Map<string, VaultFile[]>();
  for (const file of files) {
    if (file.classId === UNASSIGNED || file.materialRole === "rubrics" || file.materialRole === "past_papers") continue;
    const id = `${file.classId}/${file.topicSlug}`;
    topics.set(id, [...(topics.get(id) ?? []), file]);
  }

  const now = new Date();
  const items: QueueItem[] = [...topics].map(([id, group]) => {
    // Deadlines are sorted by date, so this is the class's next one.
    const next = deadlines.find(
      (d) => d.course_id === group[0].classId && !d.is_tbd && Date.parse(`${d.due_date.slice(0, 10)}T23:59`) >= now.getTime()
    );
    return {
      id,
      kind: next && isType(next.type) ? KIND_FROM_DEADLINE[next.type] : "decay_only",
      dueAt: next ? `${next.due_date.slice(0, 10)}T23:59` : null,
      unassistedCheckRequired: group.some((f) => f.unassistedCheckRequired),
      decayState: group.some((f) => f.decayState === "overdue" || isReviewDue(f, now)) ? "overdue" : "fresh",
      confidenceScore: Math.min(...group.map((f) => f.confidenceScore ?? 0)),
      minutes: DRILL_MINUTES,
    };
  });
  if (!items.length) return null;
  const { queue, deferredByBudget, due_tomorrow_warning } = buildQueue(items, budget, now);

  const row = (item: QueueItem) => {
    const [classId, topicSlug] = item.id.split("/");
    return (
      <li key={item.id} className="flex items-center justify-between gap-3 text-sm">
        <span className="truncate">{topicSlug}, {courses.find((c) => c.id === classId)?.name}</span>
        <button type="button" onClick={() => onDrill({ classId, topicSlug })} className={pill(false)}>Drill</button>
      </li>
    );
  };

  return (
    <section className="space-y-2 rounded-xl border border-[#27272A] bg-[#111114] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          Study next {due_tomorrow_warning && <span className="ml-2 text-xs text-amber-300">Something else is due tomorrow</span>}
        </h2>
        <label className="flex items-center gap-2 text-xs text-zinc-400">
          Minutes today
          <input type="number" min={0} step={10} value={budget} onChange={(e) => setBudget(Number(e.target.value))} className={`${FIELD} !w-20`} />
        </label>
      </div>
      <RetryToast failure={failure} />
      <ul className="space-y-1">{queue.map(row)}</ul>
      {deferredByBudget.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs text-zinc-400">Deferred by Budget ({deferredByBudget.length})</summary>
          <ul className="mt-2 space-y-1">{deferredByBudget.map(row)}</ul>
        </details>
      )}
    </section>
  );
}
