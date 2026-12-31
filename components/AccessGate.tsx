"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { aiFetch } from "@/lib/apiClient";

type State = { uid: string; status: "allowed" | "denied" | "failed"; message?: string };

// Remembers a passed check, so an invited student can still open the app offline. It only
// decides what this screen shows: firestore.rules and the API routes check for themselves.
const marker = (uid: string) => `cadence_invited_${uid}`;
function remembered(uid: string): boolean {
  try {
    return window.localStorage.getItem(marker(uid)) === "1";
  } catch {
    return false;
  }
}
function remember(uid: string, invited: boolean) {
  try {
    if (invited) window.localStorage.setItem(marker(uid), "1");
    else window.localStorage.removeItem(marker(uid));
  } catch {
    // Without storage the check simply runs every time.
  }
}

async function check(uid: string): Promise<State> {
  try {
    const res = await aiFetch("/api/access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      remember(uid, true);
      return { uid, status: "allowed" };
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    // A clear "no" closes the app even if it opened before. A passing fault does not.
    const closed = res.status === 403 || data.code === "NOT_CONFIGURED";
    if (closed) remember(uid, false);
    else if (remembered(uid)) return { uid, status: "allowed" };
    return { uid, status: res.status === 403 ? "denied" : "failed", message: data.error };
  } catch {
    return remembered(uid)
      ? { uid, status: "allowed" }
      : { uid, status: "failed", message: "Couldn't reach Cadence. Check your connection." };
  }
}

const BUTTON = "rounded-lg border border-[#27272A] px-4 py-2 text-sm text-zinc-200 hover:bg-[#18181B]";

/** Shows the app to signed-out visitors (to sign in) and to invited students only. */
export function AccessGate({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const pathname = usePathname();
  const [state, setState] = useState<State | null>(null);
  const uid = user?.uid;

  const run = useCallback((id: string) => void check(id).then(setState), []);
  useEffect(() => {
    if (uid) run(uid);
  }, [uid, run]);

  // The privacy page is public. Signed-out visitors have no data to protect.
  if (!user || pathname === "/privacy") return children;

  // A result for someone else (another account just signed in) doesn't count.
  const current = state?.uid === user.uid ? state : null;
  if (current?.status === "allowed") return children;
  // Invited before: open at once and let the check above close it if that changed.
  if (!current && remembered(user.uid)) return children;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-lg font-semibold text-white">
        {!current ? "Checking your invitation…" : current.status === "denied" ? "Cadence is invite-only" : "Couldn’t check your invitation"}
      </h1>
      {current && (
        <>
          <p className="text-sm text-zinc-400">{current.message ?? "Try again in a moment."}</p>
          <p className="break-all text-xs text-zinc-500">Signed in as {user.email}</p>
          <div className="flex gap-3">
            <button type="button" className={BUTTON} onClick={() => { setState(null); run(user.uid); }}>
              Try again
            </button>
            <button type="button" className={BUTTON} onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </>
      )}
    </main>
  );
}
