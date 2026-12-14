"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Circle, Loader2, Sparkles } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import {
  fetchWeaknessLogs,
  toggleWeaknessLogResolved,
  type WeaknessLogRecord,
} from "@/lib/firestore";

type LogFilter = "ACTIVE" | "RESOLVED" | "ALL";

export default function WeaknessLogsPage() {
  const { user } = useAuth();
  const [filter, setFilter] = useState<LogFilter>("ACTIVE");
  const [logs, setLogs] = useState<WeaknessLogRecord[]>([]);
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchWeaknessLogs(user.uid)
      .then((items) => {
        if (cancelled) return;
        setLogs(items);
        setErrorBanner(null);
        setLoadedUid(user.uid);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to load Weakness Logs."
        );
        setLoadedUid(user.uid);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const loading = Boolean(user) && loadedUid !== user?.uid;
  const activeLogs = useMemo(() => (user ? logs : []), [user, logs]);
  const filteredLogs = useMemo(() => {
    if (filter === "ACTIVE") return activeLogs.filter((l) => !l.resolved);
    if (filter === "RESOLVED") return activeLogs.filter((l) => l.resolved);
    return activeLogs;
  }, [activeLogs, filter]);

  const handleToggle = async (log: WeaknessLogRecord) => {
    if (!user) return;
    setBusyId(log.id);
    try {
      const next = !log.resolved;
      await toggleWeaknessLogResolved(user.uid, log.id, next);
      setLogs((prev) =>
        prev.map((item) => (item.id === log.id ? { ...item, resolved: next } : item))
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Weakness Logs
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Mistakes diagnosed during Two-Step Deep-Dive Coaching are auto-saved here with concise memory hooks for Weakness Recovery and Cold Review.
          </p>
        </div>

        <Link
          href="/tutor?mode=WEAKNESS_RECOVERY"
          className="inline-flex items-center gap-2 rounded-xl border border-violet-500/30 bg-violet-500/15 px-4 py-2.5 text-xs font-semibold text-violet-200 transition hover:bg-violet-500/25"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Launch Weakness Recovery
        </Link>
      </div>

      <AuthStatusBanner />

      {errorBanner ? (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {errorBanner}
        </div>
      ) : null}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#0d121c] p-1">
          {(["ACTIVE", "RESOLVED", "ALL"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                filter === tab
                  ? "bg-white/[0.08] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab === "ACTIVE" ? "Unresolved" : tab === "RESOLVED" ? "Resolved" : "All Logs"}
            </button>
          ))}
        </div>

        <span className="font-mono text-[11px] text-zinc-500">
          {filteredLogs.length} item(s) • [WEAKNESS_LOG: concept | mistake | hook]
        </span>
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-10 text-xs text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-400" />
          Loading Weakness Logs from Firestore...
        </div>
      ) : filteredLogs.length === 0 ? (
        <section className="rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-8 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-300">
            {filter === "RESOLVED" ? (
              <CheckCircle2 className="h-5 w-5" />
            ) : (
              <AlertTriangle className="h-5 w-5" />
            )}
          </div>
          <h2 className="mt-3 text-sm font-semibold text-white">
            No {filter === "ALL" ? "" : filter.toLowerCase() + " "}weakness logs yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
            When a Gem Tutor diagnoses a conceptual error, it logs the concept, mistake explanation, and memory hook directly to Cloud Firestore.
          </p>
        </section>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredLogs.map((log) => (
            <article
              key={log.id}
              className={`flex flex-col justify-between rounded-2xl border p-5 transition ${
                log.resolved
                  ? "border-emerald-500/20 bg-emerald-500/[0.03]"
                  : "border-white/[0.08] bg-[#0d121c]/90"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2
                    className={`text-sm font-semibold ${
                      log.resolved ? "text-zinc-400 line-through" : "text-white"
                    }`}
                  >
                    {log.concept}
                  </h2>
                  <button
                    type="button"
                    disabled={busyId === log.id}
                    onClick={() => void handleToggle(log)}
                    className="shrink-0 text-zinc-400 hover:text-emerald-300 disabled:opacity-50"
                    title={log.resolved ? "Mark unresolved" : "Mark resolved"}
                  >
                    {log.resolved ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    ) : (
                      <Circle className="h-5 w-5" />
                    )}
                  </button>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                  {log.mistake_explanation}
                </p>

                <div className="mt-3 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.06] p-3 text-xs text-cyan-200">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-cyan-400">
                    Memory Hook:{" "}
                  </span>
                  {log.memory_hook}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-white/[0.06] pt-3">
                <span className="font-mono text-[10px] text-zinc-500">
                  {log.created_at.slice(0, 10)}
                </span>
                <Link
                  href={`/tutor?mode=WEAKNESS_RECOVERY&prompt=${encodeURIComponent(
                    `Run a Weakness Recovery drill on "${log.concept}". Past mistake: ${log.mistake_explanation}. Memory hook: ${log.memory_hook}.`
                  )}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/20"
                >
                  <Sparkles className="h-3 w-3" />
                  Drill Concept
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
