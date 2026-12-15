"use client";

import { AlertTriangle, CheckCircle2, Circle, Compass } from "lucide-react";
import type { WeaknessLogRecord } from "@/lib/firestore";

interface WeaknessSidebarProps {
  weaknessLogs: WeaknessLogRecord[];
  busyLogId: string | null;
  onToggleResolved: (log: WeaknessLogRecord) => Promise<void>;
  onDrillConcept: (log: WeaknessLogRecord) => void;
  className?: string;
}

export function WeaknessSidebar({
  weaknessLogs,
  busyLogId,
  onToggleResolved,
  onDrillConcept,
  className = "",
}: WeaknessSidebarProps) {
  const openCount = weaknessLogs.filter((w) => !w.resolved).length;

  return (
    <aside
      className={`flex flex-col gap-3 rounded-xl border border-[#27272A] bg-[#111114] p-4 lg:col-span-3 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-zinc-400" />
          <h2 className="text-sm font-semibold text-white">Weakness logs</h2>
        </div>
        <span className="text-xs tabular-nums text-zinc-500">{openCount} open</span>
      </div>

      <p className="text-xs leading-relaxed text-zinc-400">
        Saved automatically when your tutor catches a mistake.
      </p>

      {weaknessLogs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#27272A] p-4 text-center">
          <p className="text-xs font-medium text-zinc-300">Nothing logged yet</p>
          <p className="mt-1 text-xs text-zinc-500">
            Mistakes from your sessions will show up here with a memory hook.
          </p>
        </div>
      ) : (
        <div className="max-h-[520px] space-y-2.5 overflow-y-auto overscroll-contain pr-1">
          {weaknessLogs.map((log) => (
            <article
              key={log.id}
              className={`rounded-lg border border-[#27272A] bg-[#09090B] p-3 transition ${
                log.resolved ? "opacity-60" : ""
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <h3
                  className={`text-xs font-semibold ${
                    log.resolved ? "text-zinc-400 line-through" : "text-white"
                  }`}
                >
                  {log.concept}
                </h3>
                <button
                  type="button"
                  disabled={busyLogId === log.id}
                  onClick={() => void onToggleResolved(log)}
                  className="shrink-0 text-zinc-400 transition hover:text-white disabled:opacity-50"
                  title={log.resolved ? "Reopen" : "Mark resolved"}
                  aria-label={log.resolved ? "Reopen" : "Mark resolved"}
                >
                  {log.resolved ? (
                    <CheckCircle2 className="h-4 w-4 text-zinc-100" />
                  ) : (
                    <Circle className="h-4 w-4" />
                  )}
                </button>
              </div>

              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                {log.mistake_explanation}
              </p>

              <div className="mt-2 rounded-md border border-[#27272A] bg-[#111114] px-2.5 py-1.5 text-xs leading-relaxed text-zinc-200">
                <span className="text-zinc-500">Hook: </span>
                {log.memory_hook}
              </div>

              {!log.resolved ? (
                <button
                  type="button"
                  onClick={() => onDrillConcept(log)}
                  className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#27272A] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
                >
                  <Compass className="h-3 w-3 text-zinc-400" />
                  Drill this concept
                </button>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </aside>
  );
}
