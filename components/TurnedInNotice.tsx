"use client";

import { useState } from "react";
import { fetchDashboardSnapshot, updateStudyTaskStatus, type DeadlineRecord, type StudyTaskRecord } from "@/lib/firestore";
import { friendlyError } from "@/lib/friendlyError";

/** Work Classroom says you handed in that still has sessions in the plan. */
export function TurnedInNotice({ uid, items, onDone, onError }: {
  uid: string;
  items: DeadlineRecord[];
  onDone: (deadlineId: string, tasks: StudyTaskRecord[]) => void;
  onError: (message: string) => void;
}) {
  const [done, setDone] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const left = items.filter((d) => !done.includes(d.id));
  if (left.length === 0) return null;

  const finish = async (deadlineId: string) => {
    setBusy(deadlineId);
    try {
      const { tasks } = await fetchDashboardSnapshot(uid);
      const pending = tasks.filter((t) => t.deadline_id === deadlineId && t.status === "PENDING");
      for (const task of pending) await updateStudyTaskStatus(uid, task.id, "COMPLETED");
      const ids = new Set(pending.map((t) => t.id));
      onDone(deadlineId, tasks.map((t) => (ids.has(t.id) ? { ...t, status: "COMPLETED" } : t)));
      setDone((prev) => [...prev, deadlineId]);
    } catch (err) {
      onError(friendlyError(err, "Couldn't mark that done. Please try again."));
    }
    setBusy("");
  };

  return (
    <section className="space-y-2 rounded-xl border border-[#27272A] bg-[#111114] p-4 text-xs">
      {left.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-zinc-200">
          <span>Turned in: {d.title}</span>
          <button
            type="button"
            disabled={busy !== ""}
            onClick={() => void finish(d.id)}
            className="rounded-lg bg-zinc-100 px-3 py-1.5 font-medium text-zinc-950 disabled:opacity-50"
          >
            Mark done
          </button>
        </div>
      ))}
    </section>
  );
}
