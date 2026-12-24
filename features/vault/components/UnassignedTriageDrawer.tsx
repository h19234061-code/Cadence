"use client";

import { useState } from "react";
import type { VaultFile } from "../types";
import { FIELD, pill } from "./QuickPaste";

export const ARCHIVED = "archived";
const WEEK_MS = 7 * 86_400_000;

interface Props {
  files: VaultFile[]; // unassigned only
  courses: Array<{ id: string; name: string }>;
  onMove: (ids: string[], classId: string) => Promise<void>;
  onClose: () => void;
  onSnooze?: () => void; // present when a save was blocked by the cap
}

export function UnassignedTriageDrawer({ files, courses, onMove, onClose, onSnooze }: Props) {
  const [sort, setSort] = useState<"oldest" | "largest">("oldest");
  const [oldOnly, setOldOnly] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [openedAt] = useState(() => Date.now());

  const shown = files
    .filter((f) => !oldOnly || openedAt - Date.parse(f.createdAt) > WEEK_MS)
    .sort((a, b) => (sort === "largest" ? b.text.length - a.text.length : a.createdAt.localeCompare(b.createdAt)));
  const selected = picked.filter((id) => shown.some((f) => f.id === id));

  const move = async (ids: string[], classId: string) => {
    setBusy(true);
    await onMove(ids, classId);
    setPicked([]);
    setBusy(false);
  };

  const assign = (ids: string[], label: string) => (
    <select aria-label={label} value="" disabled={busy || !ids.length} onChange={(e) => void move(ids, e.target.value)} className={`${FIELD} !w-36 shrink-0`}>
      <option value="" disabled>{label}</option>
      {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      <option value={ARCHIVED}>Archive</option>
    </select>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label="Triage No Class" className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="h-full w-full max-w-lg space-y-3 overflow-y-auto border-l border-[#27272A] bg-[#09090B] p-4">
        <div className="flex justify-between">
          <h2 className="font-semibold">{onSnooze ? "No Class is full" : "Triage No Class"}</h2>
          <button type="button" onClick={onClose} className={pill(false)}>Close</button>
        </div>
        {onSnooze && (
          <p className="text-sm text-amber-300">
            Assign or archive something, then save again. <button type="button" onClick={onSnooze} className={pill(false)}>Snooze limit for 24 hours</button>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setSort(sort === "oldest" ? "largest" : "oldest")} className={pill(false)}>Sort: {sort}</button>
          <button type="button" aria-pressed={oldOnly} onClick={() => setOldOnly(!oldOnly)} className={pill(oldOnly)}>Older than 7 days</button>
          <button type="button" onClick={() => setPicked(selected.length === shown.length ? [] : shown.map((f) => f.id))} className={pill(false)}>Select all</button>
          {assign(selected, `Move ${selected.length} to`)}
        </div>
        {!shown.length && <p className="text-sm text-zinc-400">Nothing to triage here.</p>}
        {shown.map((f) => (
          <div key={f.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" aria-label={`Select ${f.title}`} checked={picked.includes(f.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, f.id] : picked.filter((id) => id !== f.id))} />
            <span className="min-w-0 flex-1 truncate">{f.title}</span>
            {assign([f.id], "Move to")}
          </div>
        ))}
      </div>
    </div>
  );
}
