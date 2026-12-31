"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Keep diagnostics local; never show internal error details to students.
    console.error("Cadence page error", error.digest ?? "no digest");
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-5 text-center">
      <p className="font-mono text-xs tracking-[0.2em] text-zinc-500">SOMETHING WENT WRONG</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight text-white">This page could not load.</h1>
      <p role="alert" className="mt-2 text-sm leading-relaxed text-zinc-400">
        Your saved study data has not been intentionally changed. Try loading the page again.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-zinc-100 px-5 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-white"
        >
          Try again
        </button>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#27272A] px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-[#18181B]"
        >
          Back to Today
        </Link>
      </div>
    </main>
  );
}
