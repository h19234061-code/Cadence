"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Lock,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import {
  NotesUploadPanel,
  type UploadedSlideAttachment,
} from "@/components/tutor/NotesUploadPanel";
import { WeaknessSidebar } from "@/components/tutor/WeaknessSidebar";
import {
  addWeaknessLogs,
  fetchChatSession,
  fetchWeaknessLogs,
  resetChatSession,
  saveChatSession,
  toggleWeaknessLogResolved,
  type ChatMessageRecord,
  type WeaknessLogRecord,
} from "@/lib/firestore";
import {
  GEMS,
  getGemByName,
  getStreakTargetForLevel,
  POST_LEVEL_5_MODES,
  type GemName,
  type ParsedTutorResponse,
  type TutorMode,
} from "@/lib/gems";

function TutorWorkspaceInner() {
  const { user } = useAuth();
  const searchParams = useSearchParams();

  const gemParam = searchParams.get("gem");
  const modeParam = searchParams.get("mode") as TutorMode | null;
  const promptParam = searchParams.get("prompt");
  const taskIdParam = searchParams.get("taskId");
  const stageParam = searchParams.get("stage");

  const initialGem = getGemByName(gemParam ?? "Concept Explorer");
  const sessionId = useMemo(
    () => (taskIdParam ? `task_${taskIdParam}` : `gem_${initialGem.id}`),
    [taskIdParam, initialGem.id]
  );

  const urlKey = `${gemParam ?? ""}|${modeParam ?? ""}|${taskIdParam ?? ""}`;
  const [selectionOverride, setSelectionOverride] = useState<{
    key: string;
    gemName?: GemName;
    mode?: TutorMode;
  }>({ key: urlKey });

  const [sessionState, setSessionState] = useState<{
    loadedKey: string | null;
    level: number;
    streak: number;
    yellowCardActive: boolean;
    yellowCardReason: string | null;
    messages: ChatMessageRecord[];
    notesText: string;
    loadedGem?: GemName;
    loadedMode?: TutorMode;
  }>({
    loadedKey: null,
    level: 1,
    streak: 0,
    yellowCardActive: false,
    yellowCardReason: null,
    messages: [],
    notesText: "",
  });

  const [attachments, setAttachments] = useState<UploadedSlideAttachment[]>([]);
  const [weaknessLogs, setWeaknessLogs] = useState<WeaknessLogRecord[]>([]);

  const [composerText, setComposerText] = useState<string>("");
  const [sending, setSending] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [busyLogId, setBusyLogId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [autoSaveToast, setAutoSaveToast] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<"chat" | "notes" | "weakness">("chat");

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const expectedLoadKey = user ? `${user.uid}:${sessionId}` : null;
  const loadingSession = Boolean(user) && sessionState.loadedKey !== expectedLoadKey;

  const selectedGemName: GemName =
    selectionOverride.key === urlKey && selectionOverride.gemName
      ? selectionOverride.gemName
      : gemParam
      ? initialGem.name
      : sessionState.loadedGem ?? initialGem.name;

  const activeMode: TutorMode =
    selectionOverride.key === urlKey && selectionOverride.mode
      ? selectionOverride.mode
      : modeParam ?? sessionState.loadedMode ?? "MASTERY_LADDER";

  const selectedGem = useMemo(() => getGemByName(selectedGemName), [selectedGemName]);
  const currentLevel = sessionState.level;
  const currentStreak = sessionState.streak;
  const yellowCardState = {
    active: sessionState.yellowCardActive,
    reason: sessionState.yellowCardReason,
  };
  const messages = sessionState.messages;
  const notesText = sessionState.notesText;
  const streakTarget = getStreakTargetForLevel(currentLevel);

  const setSelectedGemName = (gemName: GemName) =>
    setSelectionOverride((prev) => ({
      key: urlKey,
      gemName,
      mode: prev.key === urlKey ? prev.mode : undefined,
    }));

  const setActiveMode = (mode: TutorMode) =>
    setSelectionOverride((prev) => ({
      key: urlKey,
      gemName: prev.key === urlKey ? prev.gemName : undefined,
      mode,
    }));

  const setNotesText = (next: string) =>
    setSessionState((prev) => ({ ...prev, notesText: next }));

  // Load persisted chat session + weakness logs from Cloud Firestore when user signs in
  useEffect(() => {
    if (!user) return;
    const loadKey = `${user.uid}:${sessionId}`;
    let cancelled = false;

    Promise.all([
      fetchChatSession(user.uid, sessionId),
      fetchWeaknessLogs(user.uid),
    ])
      .then(([session, logs]) => {
        if (cancelled) return;
        setWeaknessLogs(logs);
        if (session) {
          const lastModel = [...(session.messages_json ?? [])]
            .reverse()
            .find((m) => m.role === "model");
          setSessionState({
            loadedKey: loadKey,
            messages: session.messages_json ?? [],
            level: session.current_level ?? 1,
            streak: session.current_streak ?? 0,
            notesText: session.notes_text ?? "",
            loadedGem: session.gem_type,
            loadedMode: session.active_mode,
            yellowCardActive: Boolean(lastModel?.hasYellowCard),
            yellowCardReason: lastModel?.hasYellowCard
              ? lastModel.yellowCardReason ?? "Minor slip — streak preserved"
              : null,
          });
        } else {
          setSessionState({
            loadedKey: loadKey,
            messages: [],
            level: 1,
            streak: 0,
            notesText: "",
            yellowCardActive: false,
            yellowCardReason: null,
          });
        }
        setErrorBanner(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to load tutor session from Firestore."
        );
        setSessionState((prev) => ({ ...prev, loadedKey: loadKey }));
      });

    return () => {
      cancelled = true;
    };
  }, [user, sessionId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sending]);

  const sendMessageToGem = async (
    textToSend: string,
    overrideMode?: TutorMode
  ) => {
    const trimmed = textToSend.trim();
    if (!trimmed && attachments.length === 0) return;

    const effectiveMode = overrideMode ?? activeMode;
    setSending(true);
    setErrorBanner(null);
    setAutoSaveToast(null);

    const outgoingAttachments = [...attachments];
    const userMsg: ChatMessageRecord = {
      id: `msg_u_${Date.now()}`,
      role: "user",
      text: trimmed || "Please review the attached class slide(s).",
      created_at: new Date().toISOString(),
      attachmentNames: outgoingAttachments.map((a) => a.name),
    };

    const optimisticHistory = [...messages, userMsg];
    setSessionState((prev) => ({ ...prev, messages: optimisticHistory }));
    setComposerText("");
    setAttachments([]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gemName: selectedGem.name,
          activeMode: effectiveMode,
          currentLevel,
          currentStreak,
          messages: messages.map((m) => ({ role: m.role, text: m.text })),
          userMessage: userMsg.text,
          notesText,
          stageName: stageParam ?? undefined,
          weaknessLogs,
          attachments: outgoingAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            dataBase64: a.dataBase64,
          })),
        }),
      });

      const data = (await response.json()) as ParsedTutorResponse & { error?: string };
      if (!response.ok) {
        throw new Error(data.error || `Tutor request failed (${response.status})`);
      }

      const modelMsg: ChatMessageRecord = {
        id: `msg_m_${Date.now()}`,
        role: "model",
        text: data.cleanText,
        created_at: new Date().toISOString(),
        level: data.level,
        streak: data.streak,
        streakTarget: data.streakTarget,
        hasYellowCard: data.hasYellowCard,
        yellowCardReason: data.yellowCardReason,
        savedWeaknessCount: data.weaknessLogs.length,
      };

      const finalMessages = [...optimisticHistory, modelMsg];
      setSessionState((prev) => ({
        ...prev,
        messages: finalMessages,
        level: data.level,
        streak: data.streak,
        yellowCardActive: data.hasYellowCard,
        yellowCardReason: data.yellowCardReason,
      }));

      // Persist session + auto-save any parsed [WEAKNESS_LOG: ...] entries to Firestore
      if (user) {
        const now = new Date().toISOString();
        await saveChatSession(user.uid, {
          id: sessionId,
          task_id: taskIdParam,
          gem_type: selectedGem.name,
          current_level: data.level,
          current_streak: data.streak,
          active_mode: effectiveMode,
          notes_text: notesText,
          messages_json: finalMessages,
          created_at: finalMessages[0]?.created_at ?? now,
          updated_at: now,
        });

        if (data.weaknessLogs.length > 0) {
          const savedLogs = await addWeaknessLogs({
            uid: user.uid,
            courseId: "general",
            deadlineId: null,
            entries: data.weaknessLogs,
          });
          setWeaknessLogs((prev) => [...savedLogs, ...prev]);
          setAutoSaveToast(
            `Auto-saved ${savedLogs.length} weakness log(s) to Cloud Firestore.`
          );
        }
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to get response from Gemini Tutor."
      );
      setSessionState((prev) => ({ ...prev, messages }));
      setComposerText(trimmed);
      setAttachments(outgoingAttachments);
    } finally {
      setSending(false);
    }
  };

  const handleSaveNotes = async () => {
    if (!user) return;
    const now = new Date().toISOString();
    await saveChatSession(user.uid, {
      id: sessionId,
      task_id: taskIdParam,
      gem_type: selectedGem.name,
      current_level: currentLevel,
      current_streak: currentStreak,
      active_mode: activeMode,
      notes_text: notesText,
      messages_json: messages,
      created_at: messages[0]?.created_at ?? now,
      updated_at: now,
    });
    setAutoSaveToast("Study notes saved to Cloud Firestore.");
  };

  const handleResetSession = async () => {
    setResetting(true);
    setErrorBanner(null);
    try {
      setSessionState((prev) => ({
        ...prev,
        messages: [],
        level: 1,
        streak: 0,
        yellowCardActive: false,
        yellowCardReason: null,
      }));
      setConfirmReset(false);

      if (user) {
        await resetChatSession({
          uid: user.uid,
          sessionId,
          taskId: taskIdParam,
          gemType: selectedGem.name,
          activeMode,
          notesText,
        });
      }
      setAutoSaveToast("Session reset to [Level 1 | Streak: 0/3].");
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to reset session."
      );
    } finally {
      setResetting(false);
    }
  };

  const handleToggleWeaknessResolved = async (log: WeaknessLogRecord) => {
    if (!user) return;
    setBusyLogId(log.id);
    try {
      const next = !log.resolved;
      await toggleWeaknessLogResolved(user.uid, log.id, next);
      setWeaknessLogs((prev) =>
        prev.map((item) => (item.id === log.id ? { ...item, resolved: next } : item))
      );
    } finally {
      setBusyLogId(null);
    }
  };

  const handleDrillConcept = (log: WeaknessLogRecord) => {
    setMobilePane("chat");
    setActiveMode("WEAKNESS_RECOVERY");
    void sendMessageToGem(
      `Run a Weakness Recovery drill on "${log.concept}". Past mistake: ${log.mistake_explanation}. Memory hook: ${log.memory_hook}. Test me now without giving away the answer.`,
      "WEAKNESS_RECOVERY"
    );
  };

  const handleCopyPrompt = async () => {
    if (!promptParam) return;
    try {
      await navigator.clipboard.writeText(promptParam);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      setCopiedPrompt(false);
    }
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!sending) {
        void sendMessageToGem(composerText);
      }
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header: Live [Level X | Streak: Y/Z] Badge, Yellow Card Indicator, Reset/New Test */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0d121c]/95 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Live [Level X | Streak: Y/Z] Header Badge */}
              <span
                data-testid="level-streak-badge"
                className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 font-mono text-xs font-semibold text-cyan-200"
              >
                {currentLevel >= 6
                  ? "[Mastery Cleared | Level 5+]"
                  : `[Level ${currentLevel} | Streak: ${currentStreak}/${streakTarget}]`}
              </span>

              {/* Yellow Card Status Indicator */}
              <span
                data-testid="yellow-card-indicator"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-medium transition ${
                  yellowCardState.active
                    ? "border-amber-400/60 bg-amber-400/20 text-amber-200 shadow-[0_0_20px_-6px_rgba(251,191,36,0.7)]"
                    : "border-white/10 bg-white/[0.03] text-zinc-400"
                }`}
                title={
                  yellowCardState.reason ??
                  "Yellow Card Fairness: minor arithmetic, unit, or wording slips preserve your streak"
                }
              >
                <ShieldAlert
                  className={`h-3.5 w-3.5 ${
                    yellowCardState.active ? "text-amber-300" : "text-zinc-500"
                  }`}
                />
                {yellowCardState.active
                  ? "YELLOW CARD — Streak Preserved"
                  : "Yellow Card: Clear"}
              </span>

              {stageParam ? (
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-[11px] text-zinc-300">
                  {stageParam}
                </span>
              ) : null}
            </div>

            <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
              6-Gem AI Mastery Tutor{" "}
              <span className={`text-base font-medium ${selectedGem.accentClass}`}>
                — {selectedGem.name}
              </span>
            </h1>
          </div>

          {/* Reset / New Test Wipe Button */}
          <div className="flex items-center gap-2">
            {confirmReset ? (
              <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5">
                <span className="text-xs font-medium text-rose-200">
                  Wipe session?
                </span>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => void handleResetSession()}
                  className="rounded-lg bg-rose-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
                >
                  {resetting ? "Wiping..." : "Confirm"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="rounded-lg border border-white/10 px-2 py-1 text-xs text-zinc-300 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-rose-500/35 hover:bg-rose-500/10 hover:text-rose-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset / New Test
              </button>
            )}
          </div>
        </div>

        {/* 6-Gem Switcher */}
        <div className="mt-4 border-t border-white/[0.07] pt-4">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            Switch AI Mastery Gem
          </p>
          <div className="flex gap-2 overflow-x-auto pb-1.5 lg:grid lg:grid-cols-3 lg:overflow-visible lg:pb-0 xl:grid-cols-6">
            {GEMS.map((gem) => {
              const active = gem.name === selectedGem.name;
              return (
                <button
                  key={gem.id}
                  type="button"
                  onClick={() => setSelectedGemName(gem.name)}
                  className={`flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition lg:shrink ${
                    active
                      ? "border-cyan-500/45 bg-cyan-500/15 text-white"
                      : "border-white/[0.07] bg-white/[0.02] text-zinc-400 hover:border-white/15 hover:text-zinc-200"
                  }`}
                >
                  <Sparkles
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active ? "text-cyan-300" : "text-zinc-500"
                    }`}
                  />
                  <span className="whitespace-nowrap lg:truncate">{gem.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Mode Switcher (Standard + Post-Level 5 Modes) */}
        <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible lg:pb-0">
          {[
            { id: "MASTERY_LADDER" as const, label: "Mastery Ladder", locked: false },
            { id: "COLD_REVIEW" as const, label: "Cold Review", locked: false },
            ...POST_LEVEL_5_MODES.map((m) => ({
              id: m.id as TutorMode,
              label: m.label,
              locked: m.id !== "WEAKNESS_RECOVERY" && currentLevel < 5,
            })),
          ].map((mode) => (
            <button
              key={mode.id}
              type="button"
              disabled={mode.locked}
              onClick={() => setActiveMode(mode.id)}
              title={
                mode.locked
                  ? "Unlocks at Level 5 Mastery"
                  : `Switch to ${mode.label}`
              }
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition lg:py-1 ${
                activeMode === mode.id
                  ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-200"
                  : mode.locked
                  ? "cursor-not-allowed border-white/[0.05] bg-white/[0.01] text-zinc-600"
                  : "border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {mode.locked ? <Lock className="h-3 w-3" /> : null}
              <span className="whitespace-nowrap">{mode.label}</span>
            </button>
          ))}
        </div>
      </div>

      <AuthStatusBanner />

      {/* Banners */}
      {autoSaveToast ? (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <span>{autoSaveToast}</span>
          <button
            type="button"
            onClick={() => setAutoSaveToast(null)}
            className="text-emerald-300 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {errorBanner ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      ) : null}

      {/* Cold Review Quick-Launch Callout when opened from Daily Dashboard */}
      {promptParam ? (
        <section className="rounded-2xl border border-cyan-500/35 bg-cyan-500/[0.07] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold text-cyan-200">
              LAUNCHED MISSION PROMPT ({activeMode})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyPrompt()}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/30 px-2.5 py-1 text-xs text-zinc-200 hover:bg-black/50"
              >
                {copiedPrompt ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy Prompt
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendMessageToGem(promptParam)}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                <Send className="h-3 w-3" />
                Run in Tutor
              </button>
            </div>
          </div>
          <p className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-zinc-200">
            {promptParam}
          </p>
        </section>
      ) : null}

      {/* Mobile Pane Switcher (Chat | Slides & Notes | Weakness Logs) */}
      <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-white/[0.08] bg-[#0d121c] p-1 lg:hidden">
        {[
          { id: "chat" as const, label: "Tutor Chat" },
          {
            id: "notes" as const,
            label: attachments.length > 0 ? `Slides (${attachments.length})` : "Slides & Notes",
          },
          {
            id: "weakness" as const,
            label: `Weakness (${weaknessLogs.filter((w) => !w.resolved).length})`,
          },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobilePane(tab.id)}
            className={`rounded-lg px-2 py-2 text-xs font-medium transition ${
              mobilePane === tab.id
                ? "bg-cyan-500/20 text-cyan-200"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 3-Column Tutor Workspace: Left Notes/Slides | Center Stream | Right Weakness Logs */}
      <div className="grid gap-5 lg:grid-cols-12">
        <NotesUploadPanel
          notesText={notesText}
          onNotesChange={setNotesText}
          onSaveNotes={handleSaveNotes}
          attachments={attachments}
          onAddAttachments={(added) => setAttachments((prev) => [...prev, ...added])}
          onRemoveAttachment={(id) =>
            setAttachments((prev) => prev.filter((a) => a.id !== id))
          }
          canSaveToCloud={Boolean(user)}
          className={mobilePane === "notes" ? "flex" : "hidden lg:flex"}
        />

        {/* Center Pane: Conversational Tutoring Stream */}
        <section
          className={`h-[64dvh] min-h-[380px] flex-col rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 lg:col-span-6 lg:flex lg:h-[650px] ${
            mobilePane === "chat" ? "flex" : "hidden"
          }`}
        >
          <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
            <div>
              <p className="text-xs font-semibold text-white">{selectedGem.name}</p>
              <p className="text-[11px] text-zinc-500">{selectedGem.tagline}</p>
            </div>
            <span className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
              gemini-2.5-flash
            </span>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {loadingSession ? (
              <div className="flex items-center justify-center py-12 text-xs text-zinc-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-cyan-400" />
                Loading session from Firestore...
              </div>
            ) : messages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.1] bg-white/[0.015] p-5 text-center">
                <Sparkles className="mx-auto h-6 w-6 text-cyan-300" />
                <p className="mt-2 text-sm font-medium text-white">
                  Start your {selectedGem.name} session
                </p>
                <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
                  Attach class slides or notes on the left, or send a topic/question below. Levels 1–3 need a 3-streak; Levels 4–5 need a 4-streak.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {[
                    "Start Level 1 diagnostic question on my attached notes.",
                    "Quiz me with a Morning Cold Review from memory.",
                    "Give me a tricky Level 3 problem step-by-step.",
                  ].map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      disabled={sending}
                      onClick={() => void sendMessageToGem(starter)}
                      className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] text-zinc-200 transition hover:border-cyan-500/35 hover:bg-cyan-500/10"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === "user";
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-2xl border px-4 py-3 text-xs leading-relaxed ${
                        isUser
                          ? "border-cyan-500/30 bg-cyan-500/15 text-zinc-100"
                          : "border-white/[0.08] bg-[#07090e] text-zinc-200"
                      }`}
                    >
                      {!isUser && msg.hasYellowCard ? (
                        <div className="mb-2.5 flex items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-400/15 px-2.5 py-1.5 text-[11px] font-medium text-amber-200">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                          <span>
                            YELLOW CARD — {msg.yellowCardReason ?? "Minor slip, streak preserved"}
                          </span>
                        </div>
                      ) : null}

                      {isUser && msg.attachmentNames && msg.attachmentNames.length > 0 ? (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {msg.attachmentNames.map((name) => (
                            <span
                              key={name}
                              className="rounded border border-cyan-400/30 bg-cyan-950/60 px-2 py-0.5 font-mono text-[10px] text-cyan-200"
                            >
                              {name}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      <div className="whitespace-pre-wrap">{msg.text}</div>

                      {!isUser && msg.savedWeaknessCount && msg.savedWeaknessCount > 0 ? (
                        <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-200">
                          <AlertTriangle className="h-3 w-3" />
                          Saved {msg.savedWeaknessCount} Weakness Log(s)
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}

            {sending ? (
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
                <span>{selectedGem.name} is grading &amp; preparing next step...</span>
              </div>
            ) : null}

            <div ref={messagesEndRef} />
          </div>

          {/* Composer & Quick Actions */}
          <div className="border-t border-white/[0.07] p-3.5">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {[
                "I'm stuck — give a hint without the answer",
                "Check my reasoning step",
              ].map((quick) => (
                <button
                  key={quick}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendMessageToGem(quick)}
                  className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-zinc-400 transition hover:text-white disabled:opacity-50"
                >
                  {quick}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessageToGem(composerText);
              }}
              className="flex items-end gap-2"
            >
              <textarea
                rows={2}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={`Answer ${selectedGem.name} or ask a question (Enter to send)...`}
                className="flex-1 resize-none rounded-xl border border-white/10 bg-[#07090e] px-3.5 py-2.5 text-base text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/50 sm:text-xs"
              />
              <button
                type="submit"
                disabled={sending || (!composerText.trim() && attachments.length === 0)}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-cyan-500 px-4 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Send
              </button>
            </form>
          </div>
        </section>

        <WeaknessSidebar
          weaknessLogs={weaknessLogs}
          busyLogId={busyLogId}
          onToggleResolved={handleToggleWeaknessResolved}
          onDrillConcept={handleDrillConcept}
          className={mobilePane === "weakness" ? "flex" : "hidden lg:flex"}
        />
      </div>
    </div>
  );
}

export default function SixGemTutorPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-32 animate-pulse rounded-2xl bg-white/[0.04]" />
          <div className="h-96 animate-pulse rounded-2xl bg-white/[0.03]" />
        </div>
      }
    >
      <TutorWorkspaceInner />
    </Suspense>
  );
}
