"use client";

import { CheckCircle2, Database, LogIn } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";

export function AuthStatusBanner() {
  const { user, loading, isConfigured, signIn } = useAuth();

  if (loading) {
    return (
      <div className="h-14 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.02]" />
    );
  }

  if (user) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.06] px-4 py-3 text-xs">
        <div className="flex items-center gap-2.5 text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>
            Authenticated via Google as{" "}
            <strong className="font-semibold text-white">
              {user.displayName ?? user.email}
            </strong>{" "}
            — Cloud Firestore sync ready.
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
          <Database className="h-3 w-3" />
          uid: {user.uid.slice(0, 8)}…
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.07] px-4 py-3.5">
      <div className="space-y-0.5">
        <p className="text-sm font-medium text-white">
          Sign in with Google to connect your Firestore study workspace
        </p>
        <p className="text-xs text-zinc-400">
          {isConfigured
            ? "Firebase Auth & Cloud Firestore are configured from .env.local and ready for sign-in."
            : "Add your Firebase keys to .env.local to enable Google Sign-In and Cloud Firestore."}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void signIn()}
        className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
      >
        <LogIn className="h-3.5 w-3.5" />
        Sign in with Google
      </button>
    </div>
  );
}
