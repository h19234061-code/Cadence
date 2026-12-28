"use client";

import { useState, useSyncExternalStore } from "react";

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

/** The saved limit, or 0 when there isn't one. Updates as you type. */
export function useDailyMinutes(): number {
  return Number(useSyncExternalStore(subscribe, read, () => "")) || 0;
}

/** How long your study session can be today. */
export function TimeLimit() {
  const saved = useSyncExternalStore(subscribe, read, () => "");
  // Used when the browser blocks storage.
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? saved;
  const change = (next: string) => {
    setTyped(next);
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      return;
    }
    window.dispatchEvent(new Event(EVENT));
  };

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
    </section>
  );
}
