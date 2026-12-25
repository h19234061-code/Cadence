"use client";

import Link from "next/link";
import { LogIn } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { WriteStatusNotice } from "@/components/WriteStatusNotice";

export function AuthStatusBanner() {
  const { user, loading, authError, isConfigured, signIn } = useAuth();

  // Nothing to say while auth is resolving.
  if (loading) return null;

  // Signed in with no problems: stay out of the way.
  if (user && !authError) return <WriteStatusNotice />;

  // Signed in, but something went wrong.
  if (user && authError) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-900/50 bg-red-950/30 px-4 py-3 text-xs text-red-300"
      >
        {authError}
      </div>
    );
  }

  // Signed out.
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-3.5">
      <div className="space-y-0.5">
        <p className="text-sm font-medium text-white">
          Sign in to open your study workspace
        </p>
        <p className="text-xs text-zinc-400">
          {authError
            ? authError
            : isConfigured
            ? "Use your Google account to sync your courses, deadlines, and tutor sessions. Google may warn that Cadence isn't verified: tap Advanced, then Continue."
            : "Firebase keys are missing, so sign-in is unavailable."}
        </p>
        <p className="text-xs text-zinc-500">
          <Link href="/privacy" className="underline underline-offset-4 hover:text-zinc-300">
            How Cadence handles your data
          </Link>
        </p>
      </div>
      <button
        type="button"
        onClick={() => void signIn()}
        disabled={!isConfigured}
        className="inline-flex items-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
      >
        <LogIn className="h-3.5 w-3.5" />
        Sign in with Google
      </button>
    </div>
  );
}
