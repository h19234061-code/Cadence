"use client";

import { useState } from "react";
import { saveGeminiKey } from "@/lib/geminiKey";
import { GeminiKeySteps } from "@/components/tutor/GeminiKeySteps";

interface GeminiKeySetupProps {
  error?: string | null;
  onSaved?: () => void;
  headingLevel?: 1 | 2;
}

export function GeminiKeySetup({ error, onSaved, headingLevel = 1 }: GeminiKeySetupProps) {
  const Heading = headingLevel === 2 ? "h2" : "h1";
  const [value, setValue] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const key = value.trim();
    if (key.length < 20 || /\s/.test(key)) {
      setLocalError(
        "That doesn't look like a Gemini key. It's one long string with no spaces. Try copying it again."
      );
      return;
    }
    saveGeminiKey(key);
    setValue("");
    setLocalError(null);
    onSaved?.();
  };

  const shownError = localError ?? error ?? null;

  return (
    <div className="mx-auto w-full max-w-md rounded-xl border border-[#27272A] bg-[#111114] p-6">
      <Heading className="text-lg font-semibold tracking-tight text-white">
        Connect your Gemini key
      </Heading>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">
        The tutor runs on Google&rsquo;s Gemini. Everyone uses their own free key, so
        nobody else pays for your sessions. Setup takes about two minutes and you only do
        it once.
      </p>

      <div className="mt-5">
        <GeminiKeySteps />
      </div>

      <form onSubmit={handleSubmit} className="mt-6 space-y-3 border-t border-[#27272A] pt-5">
        <label htmlFor="gemini-key" className="block text-sm font-medium text-zinc-100">
          Your Gemini key
        </label>
        <input
          id="gemini-key"
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Paste your key"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3.5 py-2.5 text-base text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 sm:text-sm"
        />

        {shownError ? (
          <p role="alert" className="text-xs leading-relaxed text-red-300">
            {shownError}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={!value.trim()}
          className="w-full rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          Save key
        </button>

        <p className="text-xs leading-relaxed text-zinc-500">
          Your key is kept in this tab only, so you’ll paste it again after closing the app. You can change it any time from the tutor page.
        </p>
      </form>
    </div>
  );
}
