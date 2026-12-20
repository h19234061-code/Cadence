"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Check, Loader2, RefreshCw } from "lucide-react";
import { useGeminiKey } from "@/lib/geminiKey";
import { dismissSetup, markMissionStarted, markSetupDone, useSetupFlags } from "@/lib/setupState";

interface FirstRunChecklistProps {
  uid: string;
  hasDeadlines: boolean;
  /** True once any study task has been finished. */
  hasCompletedMission: boolean;
  syncing: boolean;
  onSync: () => void;
  firstTaskHref: string | null;
}

function StepMark({ done, number }: { done: boolean; number: number }) {
  return done ? (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-950">
      <Check className="h-3.5 w-3.5" />
    </span>
  ) : (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#27272A] text-xs tabular-nums text-zinc-400">
      {number}
    </span>
  );
}

export function FirstRunChecklist({
  uid,
  hasDeadlines,
  hasCompletedMission,
  syncing,
  onSync,
  firstTaskHref,
}: FirstRunChecklistProps) {
  const key = useGeminiKey();
  const flags = useSetupFlags(uid);

  const hasKey = Boolean(key);
  const missionDone = flags.started || hasCompletedMission;
  const allDone = hasDeadlines && hasKey && missionDone;

  // Once every step is finished, remember it so the checklist never comes back
  // (even if you later delete your deadlines).
  useEffect(() => {
    if (allDone && !flags.done) {
      markSetupDone(uid);
    }
  }, [allDone, flags.done, uid]);

  // Wait for the device check, and stay hidden once finished or dismissed.
  if (key === null) return null;
  if (flags.done || flags.dismissed || allDone) return null;

  const secondaryButton =
    "inline-flex items-center justify-center rounded-lg border border-[#27272A] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white";

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">Get set up</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Three quick steps, and you only do them once.
          </p>
        </div>
        <button
          type="button"
          onClick={() => dismissSetup(uid)}
          className="shrink-0 text-xs text-zinc-500 transition hover:text-zinc-200"
        >
          Hide
        </button>
      </div>

      <ol className="mt-5 space-y-5">
        <li className="flex gap-3.5">
          <StepMark done={hasDeadlines} number={1} />
          <div className="min-w-0 flex-1">
            <p className={`text-sm font-medium ${hasDeadlines ? "text-zinc-400" : "text-zinc-100"}`}>
              Bring in your deadlines
            </p>
            {!hasDeadlines ? (
              <>
                <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">
                  Sync pulls from Google Calendar and Classroom. Google may warn that Cadence
                  isn&rsquo;t verified. Tap Advanced, then Continue.
                </p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={onSync}
                    disabled={syncing}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-60"
                  >
                    {syncing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    {syncing ? "Syncing..." : "Sync with Google"}
                  </button>
                  <a href="#deadlines" className={secondaryButton}>
                    Or add one by hand
                  </a>
                </div>
              </>
            ) : null}
          </div>
        </li>

        <li className="flex gap-3.5">
          <StepMark done={hasKey} number={2} />
          <div className="min-w-0 flex-1">
            <p className={`text-sm font-medium ${hasKey ? "text-zinc-400" : "text-zinc-100"}`}>
              Add your free Gemini key
            </p>
            {!hasKey ? (
              <>
                <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">
                  The tutor runs on your own key, so nobody else pays for your sessions. It takes
                  about two minutes.
                </p>
                <div className="mt-3">
                  <Link href="/tutor" className={secondaryButton}>
                    Set up my key
                  </Link>
                </div>
              </>
            ) : null}
          </div>
        </li>

        <li className="flex gap-3.5">
          <StepMark done={missionDone} number={3} />
          <div className="min-w-0 flex-1">
            <p className={`text-sm font-medium ${missionDone ? "text-zinc-400" : "text-zinc-100"}`}>
              Start your first mission
            </p>
            {!missionDone ? (
              <>
                <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">
                  {hasDeadlines
                    ? "Your plan is ready. Open a mission and your tutor takes it from there."
                    : "Once you have a deadline, your plan builds itself and the first mission shows up here."}
                </p>
                {firstTaskHref ? (
                  <div className="mt-3">
                    <Link
                      href={firstTaskHref}
                      onClick={() => markMissionStarted(uid)}
                      className={secondaryButton}
                    >
                      Start my first mission
                    </Link>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </li>
      </ol>
    </section>
  );
}
