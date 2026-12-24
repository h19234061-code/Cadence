"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { fetchCoursesLite } from "@/lib/tutorContext";
import { friendlyError } from "@/lib/friendlyError";
import { SOFT_CAP } from "../backlog";
import { fetchClassFiles, moveToClass, saveVaultItems } from "../repository";
import { UNASSIGNED, type MaterialRole, type VaultDraft, type VaultFile } from "../types";
import { ColdGateModal } from "./ColdGateModal";
import { PriorityQueue } from "./PriorityQueue";
import { FIELD, pill, QuickPaste, ROLES } from "./QuickPaste";
import { RetryToast, type Failure } from "./RetryToast";

type Course = { id: string; name: string };

export function VaultTab() {
  const { user } = useAuth();
  const uid = user?.uid;
  const [courses, setCourses] = useState<Course[]>([]);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [role, setRole] = useState<MaterialRole | null>(null);
  const [triage, setTriage] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState("");
  const [drill, setDrill] = useState<{ classId: string; topicSlug?: string } | null>(null);

  const load = useCallback(async function reload(): Promise<void> {
    if (!uid) return;
    const fail = (reason: string) => setFailure({ action: "Loading the vault", reason, retry: () => void reload() });
    try {
      const list = await fetchCoursesLite(uid);
      const results = await Promise.all([UNASSIGNED, ...list.map((c) => c.id)].map((id) => fetchClassFiles(uid, id)));
      setCourses(list);
      setFiles(results.flatMap((r) => (r.ok ? r.value : [])));
      const bad = results.find((r) => !r.ok);
      if (bad && !bad.ok) fail(bad.error.message);
      else setFailure(null);
    } catch (err) {
      fail(friendlyError(err, "Couldn't load."));
    }
  }, [uid]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  if (!uid) return <p className="text-sm text-zinc-400">Sign in to open your vault.</p>;

  const save = async (draft: VaultDraft): Promise<boolean> => {
    const result = await saveVaultItems(uid, [draft]);
    if (!result.ok) {
      // The form keeps its text, so Save is also the retry.
      setFailure({ action: "Saving", reason: result.error.message });
      return false;
    }
    const v = result.value;
    const stripped = draft.visualRefs.length ? ` ${draft.visualRefs.length} visual(s) stripped.` : "";
    setNotice(v.blockedByBacklog
      ? "No Class is full. Triage it or pick a class."
      : `${v.addedCount} added, ${v.updatedCount} updated, ${v.skippedDuplicates} duplicates skipped.${stripped}`);
    if (!v.blockedByBacklog) await load();
    return !v.blockedByBacklog;
  };

  const move = async (fileId: string, classId: string): Promise<void> => {
    const result = await moveToClass(uid, fileId, classId);
    if (result.ok) return load();
    setFailure({ action: "Moving", reason: result.error.message, retry: () => void move(fileId, classId) });
  };

  const waiting = files.filter((f) => f.classId === UNASSIGNED);
  const shown = files.filter((f) => (!role || f.materialRole === role) && (!triage || f.classId === UNASSIGNED));
  const groups = [{ id: UNASSIGNED, name: "No Class" }, ...courses]
    .map((c) => ({ ...c, files: shown.filter((f) => f.classId === c.id) }))
    .filter((c) => c.files.length);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">
        Vault {waiting.length > 0 && <span className="text-sm font-normal text-zinc-400">{waiting.length} in No Class</span>}
      </h1>
      <RetryToast failure={failure} />
      {drill && <ColdGateModal uid={uid} files={files} {...drill} onClose={() => { setDrill(null); void load(); }} />}
      {waiting.length >= SOFT_CAP && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-800 bg-amber-950/30 px-3 py-2 text-sm text-amber-300">
          <span>{waiting.length} items have no class.</span>
          <button type="button" onClick={() => setTriage(!triage)} className="rounded border border-amber-700 px-2 py-1">{triage ? "Show all" : "Triage Now"}</button>
        </div>
      )}
      <PriorityQueue uid={uid} files={files} courses={courses} onDrill={setDrill} />
      <QuickPaste courses={courses} onSave={save} />
      {notice && <p role="status" className="text-sm text-zinc-400">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setRole(null)} className={pill(!role)}>All</button>
        {ROLES.map(([value, label]) => (
          <button key={value} type="button" onClick={() => setRole(value)} className={pill(role === value)}>{label}</button>
        ))}
      </div>
      {!groups.length && <p className="text-sm text-zinc-400">Nothing here. Paste material above to add it.</p>}
      {groups.map((group) => (
        <section key={group.id} className="rounded-xl border border-[#27272A] bg-[#111114] p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {group.name}
            {group.id !== UNASSIGNED && new Set(files.filter((f) => f.classId === group.id).map((f) => f.topicSlug)).size > 1 && (
              <button type="button" onClick={() => setDrill({ classId: group.id })} className={pill(false)}>Practice test</button>
            )}
          </h2>
          {[...new Set(group.files.map((f) => f.topicSlug))].sort().map((topic) => (
            <div key={topic} className="mt-3">
              <h3 className="flex items-center gap-2 text-xs text-zinc-500">
                {topic}
                <button type="button" onClick={() => setDrill({ classId: group.id, topicSlug: topic })} className={pill(false)}>Drill</button>
              </h3>
              {group.files.filter((f) => f.topicSlug === topic).map((file) => (
                <div key={file.id} className="mt-1 flex items-center justify-between gap-3 text-sm">
                  <span className="truncate">{file.title}</span>
                  {group.id === UNASSIGNED && (
                    <select aria-label={`Class for ${file.title}`} value="" onChange={(e) => void move(file.id, e.target.value)} className={`${FIELD} !w-40 shrink-0`}>
                      <option value="" disabled>Assign class</option>
                      {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  )}
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
