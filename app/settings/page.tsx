"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import { GeminiKeySetup } from "@/components/tutor/GeminiKeySetup";
import { deleteAllUserData } from "@/lib/accountData";
import { deleteCurrentAuthUser, reauthenticateForDeletion } from "@/lib/firebase";
import { friendlyError } from "@/lib/friendlyError";
import { isStudyGuide } from "@/lib/classify";
import { deleteDeadlineAndTasks, fetchDashboardSnapshot, syncScheduleChanges } from "@/lib/firestore";
import {
  DEFAULT_STUDY_PROFILE_ID,
  STUDY_PROFILES,
  addDays,
  buildScheduleForDeadlines,
  diffDays,
  generateDeadlineTasks,
  type StudyProfile,
  type StudyProfileId,
} from "@/lib/scheduler";
import { useTodayIsoDate } from "@/lib/useToday";
import { clearGeminiKey, useGeminiKey } from "@/lib/geminiKey";
import {
  clearIgnoredEventIds,
  fetchStudyProfileId,
  fetchSyncPreferences,
  saveIgnoreKeywords,
  saveStudyProfileId,
  setClassIgnored,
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

const PROFILE_ORDER: StudyProfile[] = [
  STUDY_PROFILES.standard,
  STUDY_PROFILES.college,
  STUDY_PROFILES.intense,
];

/** What a quiz, exam, and final would really get under this setting, straight from the planner. */
function sampleFor(profile: StudyProfile, today: string) {
  const make = (type: "QUIZ" | "EXAM" | "FINAL") => {
    const dueDate = addDays(today, 40);
    const { tasks } = generateDeadlineTasks(
      { id: "sample", course_id: "sample", title: "Sample", type, due_date: dueDate },
      { today, profile, idFactory: () => "sample" }
    );
    const study = tasks.filter((t) => !t.is_finals_recall);
    const minutes = study.reduce((sum, t) => sum + t.duration_mins, 0);
    const first = study.map((t) => t.scheduled_date).sort()[0];
    return { hours: Math.round(minutes / 6) / 10, days: first ? diffDays(first, dueDate) : 0 };
  };
  return { quiz: make("QUIZ"), exam: make("EXAM"), final: make("FINAL") };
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [profileId, setProfileId] = useState<StudyProfileId>(DEFAULT_STUDY_PROFILE_ID);
  const [applying, setApplying] = useState(false);
  const today = useTodayIsoDate();
  const samples = useMemo(
    () => ({
      standard: sampleFor(STUDY_PROFILES.standard, today),
      college: sampleFor(STUDY_PROFILES.college, today),
      intense: sampleFor(STUDY_PROFILES.intense, today),
    }),
    [today]
  );

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    Promise.all([
      fetchSyncPreferences(user.uid),
      fetchStudyProfileId(user.uid).catch(() => null),
    ])
      .then(([loaded, savedProfile]) => {
        if (cancelled) return;
        setPrefs(loaded);
        setProfileId(savedProfile ?? DEFAULT_STUDY_PROFILE_ID);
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
      setPrefs((prev) => (prev ? { ...prev, ignore_keywords: keywords } : prev));
      setKeywordText(keywords.join("\n"));
      setMessage("Saved. The next sync will skip anything with those words.");
    } catch (err) {
      setError(friendlyError(err, "Couldn't save that. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const handleApplyProfile = async () => {
    if (!user) return;
    setApplying(true);
    setError(null);
    setMessage(null);
    try {
      const profile = STUDY_PROFILES[profileId];
      await saveStudyProfileId(user.uid, profileId);

      // Re-plan everything unfinished with the new setting. Finished work is kept.
      const snap = await fetchDashboardSnapshot(user.uid);
      const dated = snap.deadlines.filter((d) => !d.is_tbd && Boolean(d.due_date));
      const result = buildScheduleForDeadlines(dated, {
        today,
        existingTasks: snap.tasks,
        weaknessLogs: snap.weaknessLogs,
        profile,
      });
      await syncScheduleChanges({
        uid: user.uid,
        previousTaskIds: snap.tasks.map((t) => t.id),
        previousTasks: snap.tasks,
        nextTasks: result.tasks,
      });

      const upcoming = new Set(dated.filter((d) => d.due_date >= today).map((d) => d.id));
      const crowded = result.tasks.filter(
        (t) => t.unscheduled && (t.deadline_id === null || upcoming.has(t.deadline_id))
      ).length;
      setMessage(
        crowded > 0
          ? `Plan rebuilt with the ${profile.label} setting. ${crowded} ${
              crowded === 1 ? "session was" : "sessions were"
            } too much to fit. Nothing was deleted: see "Doesn't fit" on Today.`
          : `Plan rebuilt with the ${profile.label} setting.`
      );
    } catch (err) {
      setError(friendlyError(err, "Couldn't rebuild your plan. Please try again."));
    } finally {
      setApplying(false);
    }
  };

  const handleToggleClass = async (classId: string, ignored: boolean) => {
    if (!user) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await setClassIgnored(user.uid, classId, ignored);
      setPrefs((prev) =>
        prev
          ? {
              ...prev,
              ignored_class_ids: ignored
                ? [...prev.ignored_class_ids, classId]
                : prev.ignored_class_ids.filter((id) => id !== classId),
            }
          : prev
      );
    } catch (err) {
      setError(friendlyError(err, "Couldn't save that. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  // Undated materials and announcements imported before only study guides were queued.
  const handleRemovePosts = async () => {
    if (!user) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const snap = await fetchDashboardSnapshot(user.uid);
      const posts = snap.deadlines.filter(
        (d) => /^gc[ma]_/.test(d.google_event_id ?? "") && !d.due_date && !isStudyGuide(d.title)
      );
      let tasks = snap.tasks;
      for (const post of posts) {
        tasks = await deleteDeadlineAndTasks({
          uid: user.uid,
          deadlineId: post.id,
          existingTasks: tasks,
          existingDeadlines: snap.deadlines,
        });
      }
      setMessage(`Removed ${posts.length} class ${posts.length === 1 ? "post" : "posts"}.`);
      setConfirmCleanup(false);
    } catch (err) {
      setError(friendlyError(err, "Couldn't remove them all. Please try again."));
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
      setPrefs((prev) => (prev ? { ...prev, ignored_event_ids: [] } : prev));
      setMessage("Cleared. Sync can bring those items back now.");
    } catch (err) {
      setError(friendlyError(err, "Couldn't clear that. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEverything = async () => {
    if (!user) return;
    setDeleting(true);
    setError(null);
    setMessage(null);

    // Confirm with Google first, so nothing is deleted by accident or by someone else.
    try {
      await reauthenticateForDeletion(user.email ?? undefined);
    } catch {
      setError(
        "Couldn't confirm it's you, so nothing was deleted. Allow the Google window and try again."
      );
      setDeleting(false);
      return;
    }

    try {
      await deleteAllUserData(user.uid);
    } catch (err) {
      setError(friendlyError(err, "Couldn't delete everything. Please try again."));
      setDeleting(false);
      return;
    }

    clearGeminiKey();
    try {
      await deleteCurrentAuthUser();
      setMessage("Everything was deleted, including your sign-in.");
    } catch (err) {
      console.error(err);
      setMessage(
        "Your data was deleted. Your sign-in record couldn't be removed automatically. Sign out and ask the person who runs the app to remove it."
      );
    } finally {
      setConfirmDelete(false);
      setDeleting(false);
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
          The tutor uses your own free Gemini key. It’s kept in this tab only, sent through Cadence to Google with each request, and forgotten when you close the app or sign out.
        </p>

        {geminiKey === null ? null : replacingKey || geminiKey === "" ? (
          <div className="mt-4">
            <GeminiKeySetup headingLevel={2} onSaved={() => setReplacingKey(false)} />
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
          <h2 className="text-sm font-semibold text-white">Study plan intensity</h2>
          <p className="mt-1 text-xs leading-relaxed text-zinc-400">
            How much studying your plan asks for. The hours below come straight from the planner.
            They are planned study time, not a promise of any grade. More hours only help if you
            study actively: practice problems, past exams, and recall from memory.
          </p>

          <div role="radiogroup" aria-label="Study plan intensity" className="mt-4 space-y-2.5">
            {PROFILE_ORDER.map((p) => {
              const sample = samples[p.id];
              const selected = profileId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setProfileId(p.id)}
                  className={`w-full rounded-lg border p-4 text-left transition ${
                    selected
                      ? "border-zinc-500 bg-[#18181B]"
                      : "border-[#27272A] bg-[#09090B] hover:border-zinc-600"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-zinc-100">{p.label}</span>
                    {selected ? <span className="text-xs text-zinc-400">Selected</span> : null}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">{p.description}</p>
                  <p className="mt-2 text-xs leading-relaxed tabular-nums text-zinc-500">
                    Quiz about {sample.quiz.hours} h, exam about {sample.exam.hours} h over{" "}
                    {sample.exam.days} days, final about {sample.final.hours} h over{" "}
                    {sample.final.days} days.
                    {p.weeklyReviewMinutes > 0
                      ? ` A ${p.weeklyReviewMinutes}-minute review for each class every week.`
                      : ""}{" "}
                    Up to {p.maxTasksPerDay} sessions a night.
                  </p>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={applying}
            onClick={() => void handleApplyProfile()}
            className="mt-4 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
          >
            {applying ? "Rebuilding..." : "Use this and rebuild my plan"}
          </button>
          <p className="mt-2 text-xs text-zinc-500">
            Finished work is kept. Anything unfinished is planned again.
          </p>
        </section>
      ) : null}

      {user ? (
        <section className={sectionClass}>
          <h2 className="text-sm font-semibold text-white">What Sync skips</h2>
          <p className="mt-1 text-xs text-zinc-400">
            Sync skips any calendar or event whose name has one of these as a whole word. Put one word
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
                <h3 className="text-xs font-medium text-zinc-200">Classroom classes</h3>
                <p className="mt-1 text-xs text-zinc-500">
                  Untick a class and Sync skips its assignments, materials and announcements.
                  Items already imported stay until you delete them.
                </p>
                {prefs?.classroom_classes.length ? (
                  <ul className="mt-2">
                    {prefs.classroom_classes.map((c) => (
                      <li key={c.id}>
                        <label className="flex items-center gap-2 py-1.5 text-xs text-zinc-200">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-zinc-100"
                            checked={!prefs.ignored_class_ids.includes(c.id)}
                            disabled={saving}
                            onChange={(e) => void handleToggleClass(c.id, !e.target.checked)}
                          />
                          {c.name}
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-zinc-400">Sync once to list your classes here.</p>
                )}
              </div>

              <div className="mt-5 border-t border-[#27272A] pt-4">
                <p className="text-xs text-zinc-400">
                  Remove undated materials and announcements that aren&rsquo;t study guides from
                  your deadlines. Assignments and dated items stay.
                </p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (confirmCleanup) void handleRemovePosts();
                    else setConfirmCleanup(true);
                  }}
                  className="mt-2 rounded-lg border border-[#27272A] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white disabled:opacity-50"
                >
                  {confirmCleanup ? "Tap again to remove them" : "Remove class posts"}
                </button>
              </div>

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

      {user ? (
        <section className={sectionClass}>
          <h2 className="text-sm font-semibold text-white">Your data</h2>
          <p className="mt-1 text-xs text-zinc-400">
            Delete everything Cadence stores about you: classes, deadlines, your plan, tutor chats,
            and your mistake log. It also removes your sign-in. This can&rsquo;t be undone.
          </p>
          {confirmDelete ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDeleteEverything()}
                className="rounded-lg bg-red-900/70 px-3.5 py-2 text-xs font-medium text-red-100 transition hover:bg-red-900 disabled:opacity-50"
              >
                {deleting ? "Deleting..." : "Yes, delete everything"}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(false)}
                className="rounded-lg border border-[#27272A] px-3.5 py-2 text-xs text-zinc-300 transition hover:text-white disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="mt-3 rounded-lg border border-red-900/60 px-3.5 py-2 text-xs font-medium text-red-300 transition hover:bg-red-950/40"
            >
              Delete my data
            </button>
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

      {user ? (
        <p className="text-xs text-zinc-500">
          <Link href="/privacy" className="underline underline-offset-4 hover:text-zinc-200">
            How Cadence handles your data
          </Link>
        </p>
      ) : null}
    </div>
  );
}
