import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-5 text-center">
      <p className="font-mono text-xs tracking-[0.2em] text-zinc-500">404 · PAGE NOT FOUND</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight text-white">That page is not here.</h1>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">
        The link may be old, or the page may have moved. Your study data is unaffected.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-zinc-100 px-5 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-white"
      >
        Back to Today
      </Link>
    </main>
  );
}
