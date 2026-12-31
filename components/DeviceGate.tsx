"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { terminate } from "firebase/firestore";
import { auth, db, deleteCurrentAuthUser, signOutUser } from "@/lib/firebase";
import { deleteAllUserData, revokeUserAccount } from "@/lib/accountData";
import {
  holdTabLock,
  rawJob,
  runJob,
  signInMark,
  startedHere,
  subscribeJob,
  tabIsOutOfDate,
  takeNotice,
  waitForJobLock,
  type JobDeps,
  type Outcome,
} from "@/lib/deviceData";

type View =
  | { name: "working" }
  | { name: "confirm"; answer: (remove: boolean) => void }
  | { name: "blocked" }
  | { name: "failed"; message: string }
  | { name: "reload" };

const deps = (confirmLoss: JobDeps["confirmLoss"]): JobDeps => ({
  db,
  currentSession: async () => {
    if (!auth) return null;
    await auth.authStateReady();
    const user = auth.currentUser;
    return user ? { uid: user.uid, mark: signInMark() } : null;
  },
  signOut: signOutUser,
  deleteServerData: async (uid) => void (await deleteAllUserData(uid)),
  revokeAccount: revokeUserAccount,
  deleteAuthUser: deleteCurrentAuthUser,
  confirmLoss,
});

const button = "rounded-lg border border-[#27272A] px-4 py-2.5 text-sm font-medium text-zinc-100";

/** Keeps the app closed while this browser's data is being removed. */
export default function DeviceGate({ children }: { children: React.ReactNode }) {
  const job = useSyncExternalStore(subscribeJob, rawJob, () => null);
  const [view, setView] = useState<View>({ name: "working" });
  const [notice, setNotice] = useState<string | null>(null);
  /** True once this tab's database is closed, so the app can't be shown again without a reload. */
  const closed = useRef(false);
  const release = useRef<(() => void) | null>(null);
  const busy = useRef(false);
  /** Keeps the app hidden after the job is gone, until the reload happens. */
  const [holding, setHolding] = useState(false);

  const reload = useCallback(() => {
    // Reloading offline would leave a blank browser error page.
    if (navigator.onLine) window.location.reload();
    else setView({ name: "reload" });
  }, []);

  const settle = useCallback(
    (outcome: Outcome) => {
      if (outcome.type === "done") return reload();
      if (outcome.type === "blocked") {
        setView({ name: "blocked" });
        void outcome.finished?.then((later) =>
          later.type === "failed" ? setView({ name: "failed", message: later.message }) : reload()
        );
        return;
      }
      if (outcome.type === "failed" && rawJob()) return setView({ name: "failed", message: outcome.message });
      // Cancelled, skipped, or a server deletion that failed: the job is gone.
      setNotice(outcome.type === "abandoned" ? outcome.notice : outcome.type === "failed" ? outcome.message : null);
      if (closed.current) return reload();
      setHolding(false);
      setView({ name: "working" });
    },
    [reload]
  );

  const run = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setHolding(true);
    release.current?.();
    release.current = null;
    const mine = startedHere();
    try {
      settle(
        await runJob(
          deps(
            () =>
              new Promise<boolean>((resolve) =>
                setView({
                  name: "confirm",
                  answer: (remove) => {
                    setView({ name: "working" });
                    closed.current ||= remove;
                    resolve(remove);
                  },
                })
              )
          ),
          mine
        )
      );
    } catch (err) {
      console.error(err);
      setView({ name: "failed", message: "Couldn't finish removing your data from this browser." });
    } finally {
      busy.current = false;
    }
  }, [settle]);

  /** Another tab is removing the data: close this tab's database and wait for it. */
  const giveWay = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setHolding(true);
    try {
      if (db) await terminate(db);
      closed.current = true;
      release.current?.();
      release.current = null;
      await waitForJobLock();
      // Reloads whether the job ended or its tab closed. A fresh tab can then finish it.
      reload();
    } catch (err) {
      console.error(err);
      setView({ name: "failed", message: "Another tab is signing out. Close this tab." });
    }
  }, [reload]);

  /** True for a tab that loaded with a job already waiting: it runs the job. */
  const loadedWithJob = useRef(false);
  useEffect(() => {
    loadedWithJob.current = rawJob() !== null;
  }, []);

  useEffect(() => {
    if (!job) {
      if (!rawJob()) loadedWithJob.current = false;
      if (!release.current && !closed.current) release.current = holdTabLock();
      return;
    }
    // Deferred so that unmounted screens can finish their clean-up first.
    const timer = setTimeout(() => void (startedHere() || loadedWithJob.current ? run() : giveWay()), 0);
    return () => clearTimeout(timer);
  }, [job, run, giveWay]);

  // A tab that slept through another tab's sign-out reloads. It deletes nothing that is shared.
  useEffect(() => {
    const check = () => {
      if (!rawJob() && tabIsOutOfDate()) reload();
    };
    check();
    const events = ["storage", "focus", "pageshow", "visibilitychange"] as const;
    events.forEach((name) => window.addEventListener(name, check));
    const timer = setTimeout(() => setNotice((shown) => shown ?? takeNotice()), 0);
    return () => {
      events.forEach((name) => window.removeEventListener(name, check));
      clearTimeout(timer);
    };
  }, [reload]);

  if (!job && !holding && view.name !== "reload") {
    return (
      <>
        {notice ? (
          <div role="status" className="m-3 flex items-start gap-3 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-3 text-xs text-zinc-200">
            <p className="flex-1">{notice}</p>
            <button type="button" onClick={() => setNotice(null)} className="text-zinc-400 underline">
              Dismiss
            </button>
          </div>
        ) : null}
        {children}
      </>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 px-6 text-sm text-zinc-200">
      {view.name === "working" ? <p role="status">Signing out and removing your data from this browser…</p> : null}
      {view.name === "confirm" ? (
        <>
          <p role="alert">
            Couldn’t confirm that all your changes reached your account. If you sign out now, anything that didn’t is
            deleted. To keep it, stay signed in and connect to the internet.
          </p>
          <button type="button" className={button} onClick={() => view.answer(false)}>
            Stay signed in
          </button>
          <button type="button" className={button} onClick={() => view.answer(true)}>
            Delete and sign out
          </button>
        </>
      ) : null}
      {view.name === "blocked" || view.name === "failed" ? (
        <>
          <p role="alert">
            {view.name === "failed"
              ? view.message
              : "Your data hasn’t been fully removed from this browser yet, usually because Cadence is open somewhere else."}
          </p>
          <p className="text-zinc-400">
            Close every other Cadence tab and window, then try again. If this keeps happening, clear this site’s data in
            your browser settings.
          </p>
          <button type="button" className={button} onClick={() => (view.name === "failed" ? window.location.reload() : void run())}>
            Try again
          </button>
        </>
      ) : null}
      {view.name === "reload" ? <p role="status">Done. Reload this page when you’re online.</p> : null}
    </main>
  );
}
