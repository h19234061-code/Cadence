"use client";

import { scheduleMissedReview } from "@/lib/missedReview";
import { readTutorStream, TUTOR_STREAM_TYPE } from "@/lib/tutorStream";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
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
  Zap,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import { GeminiKeySetup } from "@/components/tutor/GeminiKeySetup";
import { GeminiKeySteps } from "@/components/tutor/GeminiKeySteps";
import { clearGeminiKey, useGeminiKey } from "@/lib/geminiKey";
import { friendlyError } from "@/lib/friendlyError";
import {
  fetchCoursesLite,
  fetchDeadlinesLite,
  fetchTaskContext,
  type DeadlineLite,
  type TaskContext,
} from "@/lib/tutorContext";
import { isStudyGuide } from "@/lib/classify";
import {
  fetchMaterials,
  loadMaterialFile,
  materialsForItem,
  MaterialError,
  saveFileMaterial,
  saveNoteMaterial,
  type MaterialRecord,
} from "@/lib/materials";
import {
  NotesUploadPanel,
  type SavedMaterialItem,
  type UploadedSlideAttachment,
  type UploadToSave,
} from "@/components/tutor/NotesUploadPanel";
import { WeaknessSidebar } from "@/components/tutor/WeaknessSidebar";
import { clearTimedTestTimer, TimedTestTimer } from "@/components/tutor/TimedTestTimer";
import {
  addWeaknessLogs,
  fetchChatSession,
  fetchWeaknessLogs,
  resetChatSession,
  saveSessionNotes,
  saveChatSession,
  toggleWeaknessLogResolved,
  updateStudyTaskStatus,
  type ChatMessageRecord,
  type WeaknessLogRecord,
} from "@/lib/firestore";
import {
  GEMS,
  getGemByName,
  getStreakTargetForLevel,
  POST_LEVEL_5_MODES,
  isTutorMode,
  isTutorModeUnlocked,
  type GemName,
  type TutorMode,
} from "@/lib/gems";
import { withSavedMaterial } from "@/lib/tutorMaterials";
import { fetchClassFiles } from "@/features/vault/repository";
import { savedIsNewer, within } from "@/lib/sessionSafety";
import { aiFetch } from "@/lib/apiClient";

function TutorWorkspaceInner() {
  const { user } = useAuth();
  const geminiKey = useGeminiKey();
  const [keyError, setKeyError] = useState<string | null>(null);
  const [showKeyHelp, setShowKeyHelp] = useState(false);
  const [taskContext, setTaskContext] = useState<TaskContext | null>(null);
  const [courseOptions, setCourseOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [freeCourseId, setFreeCourseId] = useState("");
  const [freeDeadlineId, setFreeDeadlineId] = useState("");
  const [studyTargets, setStudyTargets] = useState<DeadlineLite[]>([]);
  const [taskMarkedDone, setTaskMarkedDone] = useState(false);
  const [markingDone, setMarkingDone] = useState(false);
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const searchParams = useSearchParams();

  const gemParam = searchParams.get("gem");
  const rawModeParam = searchParams.get("mode");
  const modeParam = isTutorMode(rawModeParam) ? rawModeParam : null;
  const promptParam = searchParams.get("prompt");
  const taskIdParam = searchParams.get("taskId");
  const stageParam = searchParams.get("stage");

  const initialGem = getGemByName(gemParam ?? "Concept Explorer");
  // Mastery progress belongs to the deadline, so it carries from one day's mission to the next.
  const deadlineParam = modeParam === "MASTERY_LADDER" ? searchParams.get("deadlineId") : null;
  const sessionId = useMemo(
    () =>
      deadlineParam
        ? `dl_${deadlineParam}`
        : taskIdParam
          ? `task_${taskIdParam}`
          : `gem_${initialGem.id}`,
    [deadlineParam, taskIdParam, initialGem.id]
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
  /** The reply as it arrives, before it is graded. */
  const [streamingText, setStreamingText] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [busyLogId, setBusyLogId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [autoSaveToast, setAutoSaveToast] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<"chat" | "notes" | "weakness">("chat");
  const [timerResetSignal, setTimerResetSignal] = useState(0);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  // Set at once, so a second tap (or "Drill this concept") can't start a parallel send.
  const sendingRef = useRef(false);

  const expectedLoadKey = user ? `${user.uid}:${sessionId}` : null;
  const loadingSession = Boolean(user) && sessionState.loadedKey !== expectedLoadKey;

  const selectedGemName: GemName =
    selectionOverride.key === urlKey && selectionOverride.gemName
      ? selectionOverride.gemName
      : gemParam
      ? initialGem.name
      : sessionState.loadedGem ?? initialGem.name;

  const requestedMode: TutorMode =
    selectionOverride.key === urlKey && selectionOverride.mode
      ? selectionOverride.mode
      : modeParam ?? sessionState.loadedMode ?? "MASTERY_LADDER";
  // URL parameters and persisted values must not bypass the Level 5 mode lock.
  const activeMode: TutorMode = isTutorModeUnlocked(requestedMode, sessionState.level)
    ? requestedMode
    : "MASTERY_LADDER";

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
      .catch(() => {
        if (cancelled) return;
        setErrorBanner(
          "Couldn't load your session. Reload the page to retry. Nothing has been overwritten."
        );
      });

    return () => {
      cancelled = true;
    };
  }, [user, sessionId]);

  // Which class and deadline this session belongs to, so mistakes are saved under the right one.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchCoursesLite(user.uid)
      .then((list) => {
        if (!cancelled) setCourseOptions(list);
      })
      .catch(() => {});
    fetchDeadlinesLite(user.uid)
      .then((list) => {
        const today = new Date().toLocaleDateString("en-CA");
        if (!cancelled)
          setStudyTargets(
            list.filter(
              (d) =>
                (["EXAM", "FINAL", "QUIZ"].includes(d.type) || isStudyGuide(d.title)) &&
                (d.is_tbd || d.due_date >= today)
            )
          );
      })
      .catch(() => {});
    if (taskIdParam) {
      fetchTaskContext(user.uid, taskIdParam)
        .then((ctx) => {
          if (!cancelled) setTaskContext(ctx);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [user, taskIdParam]);

  // The class this session is for decides which saved materials are offered and where uploads go.
  const activeCourseId = taskContext?.courseId ?? (freeCourseId || null);
  const activeDeadlineId = taskContext?.deadlineId ?? (freeDeadlineId || null);
  const activeTitle = studyTargets.find((d) => d.id === activeDeadlineId)?.title ?? "";
  const saveTargetLabel = courseOptions.find((c) => c.id === activeCourseId)?.name ?? null;

  useEffect(() => {
    if (!user || !activeCourseId) return;
    let cancelled = false;
    fetchMaterials(user.uid, activeCourseId)
      .then((list) => {
        if (!cancelled) setMaterials(list);
      })
      .catch(() => {
        if (!cancelled) setMaterials([]);
      });
    return () => {
      cancelled = true;
    };
  }, [user, activeCourseId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sending]);

  // Follows a growing reply only while you are already at the bottom of it.
  useEffect(() => {
    const end = messagesEndRef.current;
    const list = end?.parentElement;
    if (list && list.scrollHeight - list.scrollTop - list.clientHeight < 120) {
      list.scrollTo({ top: list.scrollHeight });
    }
  }, [streamingText]);

  const sendMessageToGem = async (
    textToSend: string,
    overrideMode?: TutorMode
  ) => {
    const trimmed = textToSend.trim();
    if (!trimmed && attachments.length === 0) return;
    if (!geminiKey || loadingSession || sendingRef.current) return;
    sendingRef.current = true;

    const effectiveMode = overrideMode ?? activeMode;
    setSending(true);
    setErrorBanner(null);
    setAutoSaveToast(null);

    // Show the message at once, before any reading over a slow connection.
    const pendingMsg: ChatMessageRecord = {
      id: `msg_u_${Date.now()}`,
      role: "user",
      text: trimmed || "Please review the attached class slide(s).",
      created_at: new Date().toISOString(),
      attachmentNames: attachments.map((a) => a.name),
    };
    setSessionState((prev) => ({ ...prev, messages: [...messages, pendingMsg] }));
    setComposerText("");

    // Another tab or device may have moved this session on since it was loaded.
    const latest = user ? await within(fetchChatSession(user.uid, sessionId), 4000) : undefined;
    const base =
      latest && savedIsNewer(messages, latest.updated_at)
        ? { messages: latest.messages_json ?? [], level: latest.current_level, streak: latest.current_streak }
        : { messages, level: currentLevel, streak: currentStreak };

    // Read on each send, so something just saved or deleted is respected.
    const vault =
      user && activeCourseId ? await within(fetchClassFiles(user.uid, activeCourseId), 4000) : undefined;
    const saved = user
      ? await withSavedMaterial({
          uid: user.uid,
          materials,
          deadlineId: activeDeadlineId,
          notesText,
          attachments,
          query: `${activeTitle} ${stageParam ?? taskContext?.stageName ?? ""} ${trimmed}`,
          vault: vault?.ok
            ? vault.value.filter((v) => !v.removed && v.sourceType !== "announcement")
            : [],
        })
      : { notesText, attachments, unopened: [] };
    if (saved.unopened.length) setErrorBanner(`Couldn't open: ${saved.unopened.join(", ")}.`);
    const outgoingAttachments = saved.attachments;
    const userMsg: ChatMessageRecord = {
      ...pendingMsg,
      attachmentNames: outgoingAttachments.map((a) => a.name),
    };

    const optimisticHistory = [...base.messages, userMsg];
    setSessionState((prev) => ({ ...prev, ...base, messages: optimisticHistory }));
    setAttachments([]);

    try {
      const response = await aiFetch("/api/chat", {
        method: "POST",
        signal: AbortSignal.timeout(75_000),
        headers: {
          "Content-Type": "application/json",
          "x-gemini-key": geminiKey,
        },
        body: JSON.stringify({
          gemName: selectedGem.name,
          activeMode: effectiveMode,
          currentLevel: base.level,
          currentStreak: base.streak,
          messages: base.messages.slice(-40).map((m) => ({ role: m.role, text: m.text.slice(0, 8000) })),
          userMessage: userMsg.text,
          notesText: saved.notesText,
          stageName: stageParam ?? taskContext?.stageName ?? undefined,
          weaknessLogs: activeCourseId
            ? weaknessLogs.filter((w) => w.course_id === activeCourseId)
            : weaknessLogs,
          attachments: outgoingAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            dataBase64: a.dataBase64,
          })),
        }),
      });

      const readError = async (): Promise<never> => {
        const data = (await response.json().catch(() => {
          throw new Error(
            response.status === 413
              ? "That message was too big to send. Attach fewer or smaller files."
              : "The tutor didn't answer properly. Please try again."
          );
        })) as { error?: string; code?: string };
        // A 401 for an expired sign-in must not delete the saved Gemini key.
        if (data.code === "INVALID_KEY" || data.code === "NO_KEY") {
          clearGeminiKey();
          setKeyError(data.error ?? "Your Gemini key didn't work. Paste it again.");
        }
        throw new Error(data.error || `Tutor request failed (${response.status})`);
      };
      const streamed = response.headers.get("content-type")?.startsWith(TUTOR_STREAM_TYPE);
      const data = response.ok && streamed
        ? await readTutorStream(response, setStreamingText)
        : await readError();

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
      setStreamingText("");
      setSessionState((prev) => ({
        ...prev,
        messages: finalMessages,
        level: data.level,
        streak: data.streak,
        yellowCardActive: data.hasYellowCard,
        yellowCardReason: data.yellowCardReason,
      }));

      // Persist session + auto-save any parsed [WEAKNESS_LOG: ...] entries to Firestore
      if (user) try {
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
            courseId: taskContext?.courseId ?? (freeCourseId || "general"),
            deadlineId: activeDeadlineId,
            entries: data.weaknessLogs,
          });
          setWeaknessLogs((prev) => [...savedLogs, ...prev]);
          scheduleMissedReview(
            user.uid,
            taskContext?.courseId ?? freeCourseId,
            data.weaknessLogs[0].concept
          );
          setAutoSaveToast(
            `Saved ${savedLogs.length} new weakness log(s).`
          );
        }
      } catch (err) {
        setErrorBanner(friendlyError(err, "You got a reply, but it couldn't be saved."));
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to get response from Gemini Tutor."
      );
      setSessionState((prev) => ({ ...prev, ...base }));
      setComposerText(trimmed);
      setAttachments(attachments);
    } finally {
      sendingRef.current = false;
      setSending(false);
      setStreamingText("");
    }
  };

  const startTimedPracticeTest = (durationMinutes: number) => {
    setMobilePane("chat");
    void sendMessageToGem(
      `Generate a full practice test using my attached and saved study materials. The strict time limit is ${durationMinutes} minutes. Present all questions at once with clear marks and instructions, do not include answers or hints, and wait for me to submit my completed responses before grading.`,
      "TIMED_PRACTICE_TEST"
    );
  };

  const handleMarkMissionDone = async () => {
    if (!user || !taskIdParam) return;
    setMarkingDone(true);
    setErrorBanner(null);
    try {
      await updateStudyTaskStatus(user.uid, taskIdParam, "COMPLETED");
      setTaskMarkedDone(true);
      setAutoSaveToast("Mission marked done.");
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't mark that done. Please try again."));
    } finally {
      setMarkingDone(false);
    }
  };

  const materialProblem = (err: unknown, fallback: string): string =>
    err instanceof MaterialError ? err.message : friendlyError(err, fallback);

  const handleSaveUpload = async (item: UploadToSave): Promise<string | null> => {
    if (!user || !activeCourseId) return "Pick a class first, then add your material.";
    try {
      const saved =
        item.text !== undefined && !item.dataBase64
          ? await saveNoteMaterial({
              uid: user.uid,
              courseId: activeCourseId,
              deadlineId: activeDeadlineId,
              name: item.name,
              text: item.text,
            })
          : await saveFileMaterial({
              uid: user.uid,
              courseId: activeCourseId,
              deadlineId: activeDeadlineId,
              name: item.name,
              mimeType: item.mimeType,
              sizeBytes: item.sizeBytes,
              dataBase64: item.dataBase64 ?? "",
            });
      setMaterials((prev) => [saved, ...prev]);
      return null;
    } catch (err) {
      return materialProblem(err, "Couldn't save that file. Please try again.");
    }
  };

  const handleUseSavedMaterial = async (id: string): Promise<string | null> => {
    const material = materials.find((m) => m.id === id);
    if (!user || !material) return "That material isn't available.";
    try {
      if (material.kind === "note") {
        const header = `--- ${material.name} ---`;
        if (!notesText.includes(header)) {
          const prefix = notesText.trim() ? `${notesText.trim()}\n\n` : "";
          setNotesText(`${prefix}${header}\n${material.text}`);
        }
        return null;
      }
      const dataBase64 = await loadMaterialFile(user.uid, material);
      const isImage = material.mime_type.startsWith("image/");
      setAttachments((prev) =>
        prev.some((a) => a.name === material.name)
          ? prev
          : [
              ...prev,
              {
                id: `saved_${material.id}`,
                name: material.name,
                mimeType: material.mime_type,
                dataBase64,
                previewUrl: isImage ? `data:${material.mime_type};base64,${dataBase64}` : undefined,
              },
            ]
      );
      return null;
    } catch (err) {
      return materialProblem(err, "Couldn't open that file. Please try again.");
    }
  };

  const handleSaveNotesToClass = async (text: string): Promise<string | null> => {
    if (!user || !activeCourseId) return "Pick a class first.";
    try {
      const saved = await saveNoteMaterial({
        uid: user.uid,
        courseId: activeCourseId,
        deadlineId: activeDeadlineId,
        name: stageParam ? `Notes: ${stageParam}` : "Notes",
        text,
      });
      setMaterials((prev) => [saved, ...prev]);
      return null;
    } catch (err) {
      return materialProblem(err, "Couldn't save your notes. Please try again.");
    }
  };

  const handleSaveNotes = async () => {
    if (!user || loadingSession) return;
    const now = new Date().toISOString();
    try {
      if (await fetchChatSession(user.uid, sessionId)) {
        await saveSessionNotes(user.uid, sessionId, notesText);
      } else {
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
      }
      setAutoSaveToast("Notes saved.");
    } catch (err) {
      setErrorBanner(friendlyError(err, "Couldn't save your notes. Please try again."));
    }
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
      clearTimedTestTimer(sessionId);
      setTimerResetSignal((value) => value + 1);
      setAutoSaveToast("Session reset. Back to Level 1.");
    } catch (err) {
      setErrorBanner(
        friendlyError(err, "Couldn't reset the session. Please try again.")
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

  const visibleMaterials = activeCourseId ? materials : [];
  const itemMaterials = materialsForItem(visibleMaterials, activeDeadlineId);
  const savedMaterialItems: SavedMaterialItem[] = [
    ...itemMaterials.attached,
    ...itemMaterials.others,
  ].map((m) => ({
    id: m.id,
    name: m.name,
    kind: m.kind,
    sizeBytes: m.size_bytes,
    forThisItem: itemMaterials.attached.includes(m),
  }));

  const missionDone = taskMarkedDone || taskContext?.status === "COMPLETED";
  const clearedLevel =
    !missionDone &&
    taskContext !== null &&
    taskContext.levelTarget !== null &&
    taskContext.levelUnits > 0 &&
    currentLevel > taskContext.levelTarget
      ? taskContext.levelTarget
      : null;

  // Still rendering on the server: wait instead of flashing the setup screen.
  if (geminiKey === null) {
    return (
      <div className="space-y-4">
        <div className="h-32 animate-pulse rounded-xl border border-[#27272A] bg-[#111114]" />
      </div>
    );
  }

  // No key on this device yet: each person brings their own.
  if (geminiKey === "") {
    return (
      <div className="pt-6">
        <GeminiKeySetup error={keyError} onSaved={() => setKeyError(null)} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Header: Live [Level X | Streak: Y/Z] Badge, Yellow Card Indicator, Reset/New Test */}
      <div className="rounded-xl border border-[#27272A] bg-[#111114] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Live [Level X | Streak: Y/Z] Header Badge */}
              <span
                data-testid="level-streak-badge"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#27272A] bg-[#18181B] px-3 py-1 font-mono text-xs font-medium tabular-nums text-zinc-100"
              >
                {currentLevel >= 6
                  ? "[Mastery Cleared | Level 5+]"
                  : `[Level ${currentLevel} | Streak: ${currentStreak}/${streakTarget}]`}
              </span>

              {/* Yellow Card Status Indicator */}
              <span
                data-testid="yellow-card-indicator"
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1 font-mono text-xs font-medium transition ${
                  yellowCardState.active
                    ? "border-amber-400/50 bg-amber-400/15 text-amber-200"
                    : "border-[#27272A] bg-transparent text-zinc-500"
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
                  ? "Yellow card: streak preserved"
                  : "Yellow card: clear"}
              </span>

              {stageParam ? (
                <span className="rounded-md border border-[#27272A] bg-[#18181B] px-2.5 py-1 font-mono text-[11px] text-zinc-300">
                  {stageParam}
                </span>
              ) : null}
            </div>

            <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
              6-Gem Tutor{" "}
              <span className="text-base font-medium text-zinc-400">
                — {selectedGem.name}
              </span>
            </h1>
          </div>

          {/* Change key + Reset / New Test Wipe Button */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowKeyHelp((open) => !open)}
              aria-expanded={showKeyHelp}
              className="text-xs text-zinc-500 transition hover:text-zinc-200"
            >
              {showKeyHelp ? "Hide key help" : "Key help"}
            </button>
            <button
              type="button"
              onClick={() => clearGeminiKey()}
              className="text-xs text-zinc-500 transition hover:text-zinc-200"
            >
              Change key
            </button>
            {confirmReset ? (
              <div className="flex items-center gap-2 rounded-lg border border-red-900/50 bg-red-950/30 px-3 py-1.5">
                <span className="text-xs font-medium text-red-300">
                  Wipe session?
                </span>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => void handleResetSession()}
                  className="rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-white disabled:opacity-50"
                >
                  {resetting ? "Wiping..." : "Confirm"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="rounded-md border border-[#27272A] px-2 py-1 text-xs text-zinc-300 hover:text-white"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#111114] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5 text-zinc-400" />
                Reset / New Test
              </button>
            )}
          </div>
        </div>

        {/* 6-Gem Switcher */}
        <div className="mt-4 border-t border-[#27272A] pt-4">
          <p className="mb-2 text-xs text-zinc-500">Choose a tutor</p>
          <div className="flex gap-2 overflow-x-auto pb-1.5 lg:grid lg:grid-cols-3 lg:overflow-visible lg:pb-0 xl:grid-cols-6">
            {GEMS.map((gem) => {
              const active = gem.name === selectedGem.name;
              return (
                <button
                  key={gem.id}
                  type="button"
                  onClick={() => setSelectedGemName(gem.name)}
                  className={`flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition lg:shrink ${
                    active
                      ? "border-zinc-500 bg-[#18181B] text-white"
                      : "border-[#27272A] bg-transparent text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
                  }`}
                >
                  <Zap
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active ? "text-zinc-200" : "text-zinc-500"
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
              locked: !isTutorModeUnlocked(m.id, currentLevel),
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
              className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition lg:py-1 ${
                activeMode === mode.id
                  ? "border-zinc-100 bg-zinc-100 text-zinc-950"
                  : mode.locked
                  ? "cursor-not-allowed border-[#27272A] text-zinc-600"
                  : "border-[#27272A] text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {mode.locked ? <Lock className="h-3 w-3" /> : null}
              <span className="whitespace-nowrap">{mode.label}</span>
            </button>
          ))}
        </div>
        {activeMode === "TIMED_PRACTICE_TEST" ? (
          <TimedTestTimer
            sessionId={sessionId}
            resetSignal={timerResetSignal}
            disabled={loadingSession || sending || !geminiKey}
            onStart={startTimedPracticeTest}
          />
        ) : null}
      </div>

      {taskIdParam ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-3">
          <p className="text-xs text-zinc-300">
            {missionDone
              ? "Mission done. Nice work."
              : clearedLevel !== null
              ? `You cleared Level ${clearedLevel}. Ready to call this mission done?`
              : stageParam
              ? `Working on: ${stageParam}`
              : "Working on a mission"}
          </p>
          {missionDone ? (
            <Link
              href="/"
              className="rounded-lg border border-[#27272A] px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
            >
              Back to Today
            </Link>
          ) : (
            <button
              type="button"
              disabled={markingDone || !user}
              onClick={() => void handleMarkMissionDone()}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                clearedLevel !== null
                  ? "bg-zinc-100 text-zinc-950 hover:bg-white"
                  : "border border-[#27272A] text-zinc-200 hover:bg-[#18181B] hover:text-white"
              }`}
            >
              {markingDone ? "Saving..." : "Mark mission done"}
            </button>
          )}
        </div>
      ) : courseOptions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <label htmlFor="practice-class">Studying for</label>
          <select
            id="practice-class"
            value={freeDeadlineId || freeCourseId}
            onChange={(e) => {
              const target = studyTargets.find((d) => d.id === e.target.value);
              setFreeDeadlineId(target?.id ?? "");
              setFreeCourseId(target?.course_id ?? e.target.value);
            }}
            className="rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-zinc-500"
          >
            <option value="">No specific class</option>
            {studyTargets.length > 0 ? (
              <optgroup label="Tests and study guides">
                {studyTargets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({courseOptions.find((c) => c.id === d.course_id)?.name ?? "No class"})
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label="Whole class">
              {courseOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          </select>
          {freeDeadlineId ? (
            <span>{materialsForItem(materials, freeDeadlineId).attached.length} saved for this test</span>
          ) : null}
        </div>
      ) : null}

      {showKeyHelp ? (
        <section className="rounded-xl border border-[#27272A] bg-[#111114] p-5">
          <h2 className="mb-4 text-sm font-semibold text-white">
            How to get a Gemini key
          </h2>
          <GeminiKeySteps />
          <button
            type="button"
            onClick={() => setShowKeyHelp(false)}
            className="mt-4 rounded-lg border border-[#27272A] px-3 py-1.5 text-xs text-zinc-300 hover:bg-[#18181B] hover:text-white"
          >
            Close
          </button>
        </section>
      ) : null}

      <AuthStatusBanner />

      {/* Banners */}
      {autoSaveToast ? (
        <div className="flex items-center justify-between rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2.5 text-xs text-zinc-200">
          <span>{autoSaveToast}</span>
          <button
            type="button"
            onClick={() => setAutoSaveToast(null)}
            className="shrink-0 text-zinc-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {errorBanner ? (
        <div className="flex items-center gap-2 rounded-xl border border-red-900/50 bg-red-950/30 px-4 py-3 text-xs text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      ) : null}

      {/* Cold Review Quick-Launch Callout when opened from Daily Dashboard */}
      {promptParam ? (
        <section className="rounded-xl border border-[#27272A] bg-[#111114] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-300">
              Mission prompt <span className="text-zinc-500">({activeMode})</span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyPrompt()}
                className="inline-flex items-center gap-1 rounded-lg border border-[#27272A] px-2.5 py-1 text-xs text-zinc-200 hover:bg-[#18181B]"
              >
                {copiedPrompt ? (
                  <>
                    <Check className="h-3 w-3 text-zinc-300" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-zinc-400" />
                    Copy prompt
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendMessageToGem(promptParam)}
                className="inline-flex items-center gap-1 rounded-lg bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-950 hover:bg-white disabled:opacity-50"
              >
                <Send className="h-3 w-3" />
                Run in tutor
              </button>
            </div>
          </div>
          <p className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-zinc-300">
            {promptParam}
          </p>
        </section>
      ) : null}

      {/* Mobile Pane Switcher (Chat | Slides & Notes | Weakness Logs) */}
      <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#27272A] bg-[#111114] p-1 lg:hidden">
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
            className={`rounded-md px-2 py-2 text-xs font-medium transition ${
              mobilePane === tab.id
                ? "bg-zinc-100 text-zinc-950"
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
          savedMaterials={user ? savedMaterialItems : undefined}
          onUseSavedMaterial={handleUseSavedMaterial}
          onSaveUpload={handleSaveUpload}
          onSaveNotesText={handleSaveNotesToClass}
          saveTargetLabel={saveTargetLabel}
          className={mobilePane === "notes" ? "flex" : "hidden lg:flex"}
        />

        {/*
          Center Pane: Conversational Tutoring Stream.
          On mobile the pane fills exactly the visible area between the sticky header
          and the fixed bottom nav (CSS variables come from AppShell), so the composer
          always sits above the tab bar. Desktop keeps a fixed 650px height.
        */}
        <section
          className={`h-[calc(100dvh_-_var(--mobile-header-h)_-_var(--mobile-nav-h)_-_1.5rem)] min-h-[420px] flex-col rounded-xl border border-[#27272A] bg-[#111114] lg:col-span-6 lg:flex lg:h-[650px] ${
            mobilePane === "chat" ? "flex" : "hidden"
          }`}
        >
          <div className="border-b border-[#27272A] px-4 py-3">
            <p className="text-xs font-semibold text-white">{selectedGem.name}</p>
            <p className="text-[11px] text-zinc-500">{selectedGem.tagline}</p>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
            {loadingSession ? (
              <div className="flex items-center justify-center py-12 text-xs text-zinc-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
                Loading your session...
              </div>
            ) : messages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#27272A] p-5 text-center">
                <Zap className="mx-auto h-6 w-6 text-zinc-400" />
                <p className="mt-2 text-sm font-medium text-white">
                  Start your {selectedGem.name} session
                </p>
                <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
                  Attach class slides or notes, or send a topic or question below. Levels 1–3 need a 3-streak; Levels 4–5 need a 4-streak.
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
                      className="rounded-lg border border-[#27272A] px-3 py-1.5 text-[11px] text-zinc-300 transition hover:bg-[#18181B] hover:text-white"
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
                      className={`max-w-[92%] rounded-xl border px-4 py-3 text-xs leading-relaxed ${
                        isUser
                          ? "border-[#27272A] bg-[#18181B] text-zinc-100"
                          : "border-[#27272A] bg-[#09090B] text-zinc-200"
                      }`}
                    >
                      {!isUser && msg.hasYellowCard ? (
                        <div className="mb-2.5 flex items-center gap-2 rounded-md border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-200">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                          <span>
                            Yellow card: {msg.yellowCardReason ?? "minor slip, streak preserved"}
                          </span>
                        </div>
                      ) : null}

                      {isUser && msg.attachmentNames && msg.attachmentNames.length > 0 ? (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {msg.attachmentNames.map((name) => (
                            <span
                              key={name}
                              className="rounded border border-[#27272A] bg-[#09090B] px-2 py-0.5 font-mono text-[10px] text-zinc-300"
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

            {sending && streamingText ? (
              <div className="flex flex-col items-start">
                <div className="max-w-[92%] whitespace-pre-wrap rounded-xl border border-[#27272A] bg-[#09090B] px-4 py-3 text-xs leading-relaxed text-zinc-200">
                  {streamingText}
                </div>
              </div>
            ) : sending ? (
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" />
                <span>{selectedGem.name} is grading &amp; preparing next step...</span>
              </div>
            ) : null}

            <div ref={messagesEndRef} />
          </div>

          {/* Composer & Quick Actions */}
          <div className="shrink-0 border-t border-[#27272A] p-3.5">
            <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
              {[
                "I'm stuck — give a hint without the answer",
                "Check my reasoning step",
              ].map((quick) => (
                <button
                  key={quick}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendMessageToGem(quick)}
                  className="shrink-0 whitespace-nowrap rounded-md border border-[#27272A] px-2.5 py-1 text-[11px] text-zinc-400 transition hover:text-white disabled:opacity-50"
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
                className="flex-1 resize-none rounded-lg border border-[#27272A] bg-[#09090B] px-3.5 py-2.5 text-base text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 sm:text-xs"
              />
              <button
                type="submit"
                disabled={sending || (!composerText.trim() && attachments.length === 0)}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-4 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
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
          <div className="h-32 animate-pulse rounded-xl border border-[#27272A] bg-[#111114]" />
          <div className="h-96 animate-pulse rounded-xl border border-[#27272A] bg-[#111114]" />
        </div>
      }
    >
      <TutorWorkspaceInner />
    </Suspense>
  );
}
