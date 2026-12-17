"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Circle, Loader2, Compass } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { friendlyError } from "@/lib/friendlyError";
import { fetchCoursesLite } from "@/lib/tutorContext";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import {
  fetchWeaknessLogs,
  toggleWeaknessLogResolved,
  type WeaknessLogRecord,
} from "@/lib/firestore";

type LogFilter = "ACTIVE" | "RESOLVED" | "ALL";

const FILTER_LABELS: Record<LogFilter, string> = {
  ACTIVE: "Unresolved",
  RESOLVED: "Resolved",
  ALL: "All",
};

const EMPTY_TITLES: Record<LogFilter, string> = {
  ACTIVE: "No unresolved logs",
  RESOLVED: "No resolved logs yet",
  ALL: "No logs yet",
};

export default function WeaknessLogsPage() {
  const { user } = useAuth();
  const [filter, setFilter] = useState<LogFilter>("ACTIVE");
  const [logs, setLogs] = useState<WeaknessLogRecord[]>([]);
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [courseNames, setCourseNames] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    Promise.all([
      fetchWeaknessLogs(user.uid),
      fetchCoursesLite(user.uid).catch(() => []),
    ])
      .then(([items, courseList]) => {
        if (cancelled) return;
        setLogs(items);
        setCourseNames(new Map(courseList.map((c) => [c.id, c.name])));
        setErrorBanner(null);
        setLoadedUid(user.uid);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(
          friendlyError(err, "Couldn't load your logs. Please try again.")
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
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#27272A] pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Weakness Logs
          </h1>
          <p className="mt-1 max-w-xl text-sm text-zinc-400">
            Mistakes your tutor caught, each with a short memory hook. Drill them here until
            they stick.
          </p>
        </div>

        <Link
          href="/tutor?mode=WEAKNESS_RECOVERY"
          className="inline-flex items-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white"
        >
          <Compass className="h-3.5 w-3.5" />
          Start a recovery drill
        </Link>
      </div>

      <AuthStatusBanner />

      {errorBanner ? (
        <div className="rounded-xl border border-red-900/50 bg-red-950/30 px-4 py-3 text-xs text-red-300">
          {errorBanner}
        </div>
      ) : null}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[#27272A] bg-[#111114] p-1">
          {(["ACTIVE", "RESOLVED", "ALL"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                filter === tab
                  ? "bg-zinc-100 text-zinc-950"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {FILTER_LABELS[tab]}
            </button>
          ))}
        </div>

        <span className="text-xs tabular-nums text-zinc-500">
          {filteredLogs.length} {filteredLogs.length === 1 ? "log" : "logs"}
        </span>
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] p-10 text-xs text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
          Loading your logs...
        </div>
      ) : filteredLogs.length === 0 ? (
        <section className="rounded-xl border border-dashed border-[#27272A] bg-[#111114] p-8 text-center">
          {filter === "RESOLVED" ? (
            <CheckCircle2 className="mx-auto h-6 w-6 text-zinc-400" />
          ) : (
            <AlertTriangle className="mx-auto h-6 w-6 text-zinc-400" />
          )}
          <h2 className="mt-3 text-sm font-semibold text-white">{EMPTY_TITLES[filter]}</h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
            When your tutor catches a mistake in a session, it lands here with a memory hook.
          </p>
        </section>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredLogs.map((log) => (
            <article
              key={log.id}
              className={`flex flex-col justify-between rounded-xl border border-[#27272A] bg-[#111114] p-5 transition ${
                log.resolved ? "opacity-60" : ""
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
                    className="shrink-0 text-zinc-400 transition hover:text-white disabled:opacity-50"
                    title={log.resolved ? "Mark unresolved" : "Mark resolved"}
                    aria-label={log.resolved ? "Mark unresolved" : "Mark resolved"}
                  >
                    {log.resolved ? (
                      <CheckCircle2 className="h-5 w-5 text-zinc-100" />
                    ) : (
                      <Circle className="h-5 w-5" />
                    )}
                  </button>
                </div>

                {courseNames.get(log.course_id) ? (
                  <p className="mt-0.5 text-xs text-zinc-500">{courseNames.get(log.course_id)}</p>
                ) : null}

                <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                  {log.mistake_explanation}
                </p>

                <div className="mt-3 rounded-lg border border-[#27272A] bg-[#09090B] p-3 text-xs leading-relaxed text-zinc-200">
                  <span className="text-zinc-500">Memory hook: </span>
                  {log.memory_hook}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[#27272A] pt-3">
                <span className="text-xs tabular-nums text-zinc-500">
                  {log.created_at.slice(0, 10)}
                </span>
                <Link
                  href={`/tutor?mode=WEAKNESS_RECOVERY&prompt=${encodeURIComponent(
                    `Run a Weakness Recovery drill on "${log.concept}". Past mistake: ${log.mistake_explanation}. Memory hook: ${log.memory_hook}.`
                  )}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
                >
                  <Compass className="h-3 w-3 text-zinc-400" />
                  Drill this concept
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
