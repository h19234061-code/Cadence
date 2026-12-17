"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import { GeminiKeySetup } from "@/components/tutor/GeminiKeySetup";
import { friendlyError } from "@/lib/friendlyError";
import { clearGeminiKey, useGeminiKey } from "@/lib/geminiKey";
import {
  clearIgnoredEventIds,
  fetchSyncPreferences,
  saveIgnoreKeywords,
  type SyncPreferences,
} from "@/lib/settings";

const FEEDBACK_URL = process.env.NEXT_PUBLIC_FEEDBACK_URL;

function parseKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[\n,]/)
        .map((word) => word.trim().toLowerCase())
        .filter((word) => word.length > 0 && word.length <= 60)
    )
  ).slice(0, 50);
}

function maskKey(key: string): string {
  return key.length > 8 ? `${key.slice(0, 4)}...${key.slice(-4)}` : "saved";
}

export default function SettingsPage() {
  const { user, signOut } = useAuth();
  const geminiKey = useGeminiKey();

  const [replacingKey, setReplacingKey] = useState(false);
  const [prefs, setPrefs] = useState<SyncPreferences | null>(null);
  const [prefsUid, setPrefsUid] = useState<string | null>(null);
  const [keywordText, setKeywordText] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchSyncPreferences(user.uid)
      .then((loaded) => {
        if (cancelled) return;
        setPrefs(loaded);
        setKeywordText(loaded.ignore_keywords.join("\n"));
        setPrefsUid(user.uid);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(friendlyError(err, "Couldn't load your settings. Please try again."));
        setPrefsUid(user.uid);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const prefsLoading = Boolean(user) && prefsUid !== user?.uid;

  const handleSaveKeywords = async () => {
    if (!user) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const keywords = parseKeywords(keywordText);
      await saveIgnoreKeywords(user.uid, keywords);
      setPrefs((prev) => ({
        ignore_keywords: keywords,
        ignored_event_ids: prev?.ignored_event_ids ?? [],
      }));
      setKeywordText(keywords.join("\n"));
      setMessage("Saved. The next sync will skip anything with those words.");
    } catch (err) {
      setError(friendlyError(err, "Couldn't save that. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const handleClearIgnored = async () => {
    if (!user) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await clearIgnoredEventIds(user.uid);
      setPrefs((prev) => ({
        ignore_keywords: prev?.ignore_keywords ?? [],
        ignored_event_ids: [],
      }));
      setMessage("Cleared. Sync can bring those items back now.");
    } catch (err) {
      setError(friendlyError(err, "Couldn't clear that. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const sectionClass = "rounded-xl border border-[#27272A] bg-[#111114] p-5";

  return (
    <div className="space-y-6">
      <div className="border-b border-[#27272A] pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          Settings
        </h1>
        <p className="mt-1 text-sm text-zinc-400">Your account, your tutor key, and what Sync skips.</p>
      </div>

      <AuthStatusBanner />

      {message ? (
        <div className="rounded-xl border border-[#27272A] bg-[#111114] px-4 py-3 text-xs text-zinc-200">
          {message}
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-900/50 bg-red-950/30 px-4 py-3 text-xs text-red-300"
        >
          {error}
        </div>
      ) : null}

      {user ? (
        <section className={sectionClass}>
          <h2 className="text-sm font-semibold text-white">Account</h2>
          <p className="mt-1 text-xs text-zinc-400">
            Signed in as <span className="text-zinc-200">{user.email}</span>
          </p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-3 rounded-lg border border-[#27272A] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
          >
            Sign out
          </button>
        </section>
      ) : null}

      <section id="gemini" className={sectionClass}>
        <h2 className="text-sm font-semibold text-white">Gemini key</h2>
        <p className="mt-1 text-xs text-zinc-400">
          The tutor uses your own free Gemini key. It stays on this device only.
        </p>

        {geminiKey === null ? null : replacingKey || geminiKey === "" ? (
          <div className="mt-4">
            <GeminiKeySetup onSaved={() => setReplacingKey(false)} />
            {replacingKey && geminiKey !== "" ? (
              <button
                type="button"
                onClick={() => setReplacingKey(false)}
                className="mt-3 text-xs text-zinc-400 transition hover:text-white"
              >
                Cancel
              </button>
            ) : null}
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <span className="rounded-md border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-xs tabular-nums text-zinc-300">
              {maskKey(geminiKey)}
            </span>
            <button
              type="button"
              onClick={() => setReplacingKey(true)}
              className="rounded-lg border border-[#27272A] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
            >
              Replace key
            </button>
            <button
              type="button"
              onClick={() => clearGeminiKey()}
              className="text-xs text-zinc-400 transition hover:text-white"
            >
              Remove from this device
            </button>
          </div>
        )}
      </section>

      {user ? (
        <section className={sectionClass}>
          <h2 className="text-sm font-semibold text-white">What Sync skips</h2>
          <p className="mt-1 text-xs text-zinc-400">
            Sync skips any calendar or event whose name contains one of these words. Put one word
            or phrase per line, like <span className="text-zinc-200">gym</span> or{" "}
            <span className="text-zinc-200">practice</span>.
          </p>

          {prefsLoading ? (
            <div className="mt-4 flex items-center text-xs text-zinc-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Loading...
            </div>
          ) : (
            <>
              <label htmlFor="ignore-words" className="sr-only">
                Words to skip
              </label>
              <textarea
                id="ignore-words"
                rows={5}
                value={keywordText}
                onChange={(e) => setKeywordText(e.target.value)}
                placeholder={"gym\npractice\ndinner"}
                className="mt-3 w-full resize-y rounded-lg border border-[#27272A] bg-[#09090B] p-3 text-base leading-relaxed text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 sm:text-xs"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveKeywords()}
                className="mt-3 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save"}
              </button>

              <div className="mt-5 border-t border-[#27272A] pt-4">
                <p className="text-xs text-zinc-400">
                  When you delete an imported deadline, Sync remembers and won&rsquo;t add it
                  back. For a repeating event, that covers the whole series.
                </p>
                <p className="mt-2 text-xs text-zinc-500">
                  Remembered items:{" "}
                  <span className="tabular-nums text-zinc-300">
                    {prefs?.ignored_event_ids.length ?? 0}
                  </span>
                </p>
                {(prefs?.ignored_event_ids.length ?? 0) > 0 ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleClearIgnored()}
                    className="mt-2 rounded-lg border border-[#27272A] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white disabled:opacity-50"
                  >
                    Forget them
                  </button>
                ) : null}
              </div>
            </>
          )}
        </section>
      ) : null}

      {FEEDBACK_URL ? (
        <section className={sectionClass}>
          <h2 className="text-sm font-semibold text-white">Help</h2>
          <p className="mt-1 text-xs text-zinc-400">
            Something confusing or broken? Tell the person who set this up.
          </p>
          <a
            href={FEEDBACK_URL}
            className="mt-3 inline-block rounded-lg border border-[#27272A] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
          >
            Send feedback
          </a>
        </section>
      ) : null}
    </div>
  );
}
