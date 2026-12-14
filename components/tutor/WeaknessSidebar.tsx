"use client";

import { AlertTriangle, CheckCircle2, Circle, Sparkles } from "lucide-react";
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
    <aside className={`flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-4 lg:col-span-3 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
            Weakness Logs
          </h2>
        </div>
        <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
          {openCount} Open
        </span>
      </div>

      <p className="text-[11px] leading-relaxed text-zinc-400">
        Auto-saved to Cloud Firestore whenever a Gem diagnoses a conceptual error (`[WEAKNESS_LOG]`).
      </p>

      {weaknessLogs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] p-4 text-center">
          <p className="text-xs font-medium text-zinc-300">No weakness logs yet</p>
          <p className="mt-1 text-[11px] text-zinc-500">
            Mistakes caught during Two-Step Coaching appear here automatically with memory hooks.
          </p>
        </div>
      ) : (
        <div className="max-h-[520px] space-y-2.5 overflow-y-auto pr-1">
          {weaknessLogs.map((log) => (
            <article
              key={log.id}
              className={`rounded-xl border p-3 transition ${
                log.resolved
                  ? "border-emerald-500/20 bg-emerald-500/[0.03] opacity-75"
                  : "border-white/[0.08] bg-[#07090e]"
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
                  className="shrink-0 text-zinc-400 transition hover:text-emerald-300 disabled:opacity-50"
                  title={log.resolved ? "Reopen weakness" : "Mark resolved"}
                >
                  {log.resolved ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Circle className="h-4 w-4" />
                  )}
                </button>
              </div>

              <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
                {log.mistake_explanation}
              </p>

              <div className="mt-2 rounded-lg border border-cyan-500/20 bg-cyan-500/[0.06] px-2.5 py-1.5 text-[11px] text-cyan-200">
                <span className="font-mono text-[10px] uppercase tracking-wider text-cyan-400">
                  Hook:{" "}
                </span>
                {log.memory_hook}
              </div>

              {!log.resolved ? (
                <button
                  type="button"
                  onClick={() => onDrillConcept(log)}
                  className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2.5 py-1.5 text-[11px] font-medium text-violet-200 transition hover:bg-violet-500/20"
                >
                  <Sparkles className="h-3 w-3" />
                  Drill in Weakness Recovery
                </button>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </aside>
  );
}
