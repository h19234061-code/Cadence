"use client";

import { useEffect, useRef, useState } from "react";

const DURATIONS = [10, 15, 20, 30, 45, 60] as const;

type SavedTimer = { startedAt: number; durationMinutes: number };

const timerStorageKey = (sessionId: string) => `cadence_timed_test_${encodeURIComponent(sessionId)}`;

export function clearTimedTestTimer(sessionId: string): void {
  try {
    window.sessionStorage.removeItem(timerStorageKey(sessionId));
  } catch {
    // A cleared in-memory component state is still sufficient when storage is unavailable.
  }
}

function validTimer(value: unknown): value is SavedTimer {
  if (!value || typeof value !== "object") return false;
  const timer = value as Record<string, unknown>;
  return Number.isFinite(timer.startedAt) &&
    typeof timer.startedAt === "number" &&
    Number.isInteger(timer.durationMinutes) &&
    DURATIONS.includes(timer.durationMinutes as (typeof DURATIONS)[number]);
}

function formatRemaining(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

export function TimedTestTimer({
  sessionId,
  disabled = false,
  resetSignal = 0,
  onStart,
}: {
  sessionId: string;
  disabled?: boolean;
  resetSignal?: number;
  onStart: (durationMinutes: number) => void;
}) {
  const storageKey = timerStorageKey(sessionId);
  const [durationMinutes, setDurationMinutes] = useState<number>(30);
  const [timer, setTimer] = useState<SavedTimer | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const previousReset = useRef(resetSignal);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      try {
        const raw = window.sessionStorage.getItem(storageKey);
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        setTimer(validTimer(parsed) ? parsed : null);
        if (raw && !validTimer(parsed)) window.sessionStorage.removeItem(storageKey);
      } catch {
        setTimer(null);
      }
      setNow(Date.now());
      setReadyKey(storageKey);
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [storageKey]);

  useEffect(() => {
    if (previousReset.current === resetSignal) return;
    previousReset.current = resetSignal;
    setTimer(null);
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch {
      // The in-memory timer still resets if browser storage is unavailable.
    }
  }, [resetSignal, storageKey]);

  useEffect(() => {
    if (readyKey !== storageKey || !timer) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [readyKey, storageKey, timer]);

  useEffect(() => {
    if (readyKey !== storageKey) return;
    try {
      if (timer) window.sessionStorage.setItem(storageKey, JSON.stringify(timer));
      else window.sessionStorage.removeItem(storageKey);
    } catch {
      // Timer remains usable in memory when session storage is unavailable.
    }
  }, [readyKey, storageKey, timer]);

  const remainingSeconds = timer
    ? Math.max(0, Math.ceil((timer.startedAt + timer.durationMinutes * 60_000 - now) / 1000))
    : 0;
  const expired = Boolean(timer && remainingSeconds === 0);

  const start = () => {
    if (disabled || readyKey !== storageKey || timer) return;
    const next = { startedAt: Date.now(), durationMinutes };
    setNow(next.startedAt);
    setTimer(next);
    onStart(durationMinutes);
  };

  const reset = () => {
    setTimer(null);
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch {
      // The in-memory timer still resets if browser storage is unavailable.
    }
  };

  return (
    <section
      aria-label="Timed practice test timer"
      className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2.5"
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-zinc-200">Timed practice test</p>
        {timer ? (
          <>
            <p
              role="timer"
              aria-live="off"
              data-testid="timed-test-countdown"
              className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${expired ? "text-amber-300" : "text-zinc-100"}`}
            >
              {formatRemaining(remainingSeconds)}
            </p>
            <p role={expired ? "status" : undefined} className="text-[11px] text-zinc-500">
              {expired
                ? "Time's up. Send your answers below for grading."
                : `${timer.durationMinutes}-minute test in progress. The timer continues if you reload this tab.`}
            </p>
          </>
        ) : (
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Choose a time limit, then generate your test and start the countdown.
          </p>
        )}
      </div>

      {!timer ? (
        <div className="flex items-center gap-2">
          <label htmlFor="timed-test-duration" className="sr-only">Time limit</label>
          <select
            id="timed-test-duration"
            value={durationMinutes}
            disabled={disabled || readyKey !== storageKey}
            onChange={(event) => setDurationMinutes(Number(event.target.value))}
            className="rounded-md border border-[#3F3F46] bg-[#18181B] px-2 py-2 text-xs text-zinc-100 outline-none focus:border-zinc-400 disabled:opacity-50"
          >
            {DURATIONS.map((minutes) => (
              <option key={minutes} value={minutes}>{minutes} min</option>
            ))}
          </select>
          <button
            type="button"
            disabled={disabled || readyKey !== storageKey}
            onClick={start}
            className="rounded-md bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            Generate &amp; start
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={reset}
          className="rounded-md border border-[#3F3F46] px-3 py-2 text-xs text-zinc-300 hover:bg-[#18181B]"
        >
          Reset timer
        </button>
      )}
    </section>
  );
}
