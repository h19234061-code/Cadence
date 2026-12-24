"use client";

import { useState } from "react";
import { ACCEPT, extractPages } from "../extract";
import { matchClass } from "../matcher";
import { RetryToast, type Failure } from "./RetryToast";
import { suggestMaterialRole } from "../roles";
import { stripVisuals } from "../text";
import type { MaterialRole, VaultDraft } from "../types";

export const ROLES: ReadonlyArray<[MaterialRole, string]> = [
  ["notes", "Notes"], ["worksheets", "Worksheets"], ["past_papers", "Past Papers"], ["rubrics", "Rubrics"],
];
export const FIELD = "w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-sm";
export const pill = (on: boolean) =>
  `rounded-full border px-3 py-1 text-xs ${on ? "border-zinc-300 text-white" : "border-[#27272A] text-zinc-400"}`;

interface Props {
  courses: Array<{ id: string; name: string }>;
  onSave: (draft: VaultDraft) => Promise<boolean>;
}

export function QuickPaste({ courses, onSave }: Props) {
  const [title, setTitle] = useState("");
  const [topic, setTopic] = useState("");
  const [chosenClass, setClassId] = useState<string | null>(null);
  const [pages, setPages] = useState<string[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<MaterialRole | null>(null);
  const [busy, setBusy] = useState(false);
  const role = picked ?? suggestMaterialRole(title);

  const match = matchClass({ title, text }, courses.map((c) => ({ ...c, aliases: [], topics: [] })));
  const classId = chosenClass ?? (match.ambiguous ? "" : match.candidates[0].classId);

  const upload = async (file: File): Promise<void> => {
    setBusy(true);
    setFailure(null);
    try {
      const next = await extractPages(file);
      setPages(next);
      setText(next.join("\n\n"));
      setTitle(file.name.replace(/\.[^.]+$/, ""));
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Couldn't read the file.";
      setFailure({ action: "Upload", reason, retry: () => void upload(file) });
    }
    setBusy(false);
  };

  const save = async () => {
    setBusy(true);
    const clean = stripVisuals(pages ?? [text], title);
    const saved = await onSave({
      title: title.trim(), text: clean.text, classId: classId || null, topic,
      sourceType: role === "rubrics" ? "rubric" : pages ? "pdf" : "email_paste", materialRole: role,
      visualRefs: clean.visualRefs, schedule: null, scope: "", externalSourceId: null,
    });
    setBusy(false);
    if (saved) { setTitle(""); setTopic(""); setText(""); setPicked(null); setPages(null); setClassId(null); }
  };

  return (
    <details className="rounded-xl border border-[#27272A] bg-[#111114] p-4">
      <summary className="cursor-pointer text-sm font-medium">Add a file, paste or rubric</summary>
      <div className="mt-3 space-y-2">
        <input type="file" aria-label="File" accept={ACCEPT} disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} className="text-sm" />
        <RetryToast failure={failure} />
        <p className="text-xs text-zinc-500">Check the class, topic and type before saving.</p>
        <input aria-label="Title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} className={FIELD} />
        <input aria-label="Topic" placeholder="Topic" value={topic} onChange={(e) => setTopic(e.target.value)} className={FIELD} />
        <select aria-label="Class" value={classId} onChange={(e) => setClassId(e.target.value)} className={FIELD}>
          <option value="">No Class</option>
          {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <textarea aria-label="Text" placeholder="Paste from Moodle, Canvas or email" rows={6} value={text} onChange={(e) => { setText(e.target.value); setPages(null); }} className={FIELD} />
        <div className="flex flex-wrap gap-2">
          {ROLES.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={role === value} onClick={() => setPicked(value)} className={pill(role === value)}>{label}</button>
          ))}
        </div>
        <button type="button" disabled={busy || !title.trim() || !text.trim()} onClick={() => void save()} className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 disabled:opacity-40">
          {busy ? "Saving…" : "Save to vault"}
        </button>
      </div>
    </details>
  );
}
