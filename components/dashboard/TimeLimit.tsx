"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { fitToLimit } from "@/lib/dailyLimit";
import type { StudyTaskRecord } from "@/lib/firestore";
import { tutorHrefForTask } from "@/lib/taskLinks";

const KEY = "cadence_daily_minutes";
const EVENT = "cadence-daily-minutes";

function read(): string {
  try {
    return window.localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

interface TimeLimitProps {
  tasks: StudyTaskRecord[];
  today: string;
  courseName: (courseId: string) => string | undefined;
}

export function TimeLimit({ tasks, today, courseName }: TimeLimitProps) {
  const saved = useSyncExternalStore(subscribe, read, () => "");
  // Used when the browser blocks storage.
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? saved;
  const minutes = Number(value);
  const plan = minutes > 0 ? fitToLimit(tasks, minutes, today) : null;

  const change = (next: string) => {
    setTyped(next);
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      return;
    }
    window.dispatchEvent(new Event(EVENT));
  };

  const row = (task: StudyTaskRecord) => (
    <li key={task.id} className="flex items-center justify-between gap-3">
      <Link href={tutorHrefForTask(task, courseName(task.course_id))} className="min-w-0 truncate hover:text-white">
        {task.stage_name}
      </Link>
      <span className="shrink-0 text-zinc-500">{task.duration_mins} min</span>
    </li>
  );

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-4 text-xs text-zinc-300">
      <label className="flex items-center justify-between gap-3 text-sm font-semibold text-white">
        Minutes you have today
        <input
          type="number"
          min={0}
          step={15}
          value={value}
          onChange={(e) => change(e.target.value)}
          placeholder="No limit"
          className="w-24 rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm font-normal"
        />
      </label>
      {plan && (
        <>
          <p className="mt-3 text-zinc-400">
            {plan.fits.length > 0
              ? `Do these (${plan.used} of ${minutes} min):`
              : plan.over.length > 0
                ? "Nothing fits in that time. Try the shortest one below."
                : "Nothing left for today."}
          </p>
          <ul className="mt-2 space-y-1">{plan.fits.map(row)}</ul>
          {plan.over.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-amber-300">Over your limit ({plan.over.length})</summary>
              <ul className="mt-2 space-y-1">{plan.over.map(row)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
