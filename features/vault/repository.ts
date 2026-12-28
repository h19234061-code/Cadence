import { collection, doc, getDoc, getDocs, getDocsFromCache, writeBatch, type Firestore } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { friendlyError } from "@/lib/friendlyError";
import { settleWrite } from "@/lib/settleWrite";
import { checkBacklog } from "./backlog";
import { planSave } from "./dedup";
import { nextDrillStreak } from "./spacing";
import { MAX_TEXT_CHARS } from "./text";
import { UNASSIGNED, type IndexEntry, type SaveCounts, type VaultDraft, type VaultFile } from "./types";

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: { message: string; retryable: boolean } };

async function attempt<T>(work: (firestore: Firestore) => Promise<T>): Promise<Result<T>> {
  try {
    if (!db) throw new Error("Cloud Firestore is not configured.");
    return { ok: true, value: await work(db) };
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
    const retryable = !code.includes("permission-denied") && !code.includes("invalid-argument");
    return { ok: false, error: { message: friendlyError(err, "Couldn't save. Please retry."), retryable } };
  }
}

/** Applies the change on screen first and undoes it if the save fails. */
export async function runOptimistic<T>(
  apply: () => void,
  rollback: () => void,
  commit: () => Promise<Result<T>>
): Promise<Result<T>> {
  apply();
  const result = await commit();
  if (!result.ok) rollback();
  return result;
}

const indexCol = (f: Firestore, uid: string) => collection(f, "users", uid, "vaultIndex");
const fileRef = (f: Firestore, uid: string, e: Pick<IndexEntry, "classId" | "topicSlug" | "fileId">) =>
  doc(f, "users", uid, "classes", e.classId, "topics", e.topicSlug, "files", e.fileId);

async function readIndex(f: Firestore, uid: string): Promise<IndexEntry[]> {
  const snap = await getDocs(indexCol(f, uid));
  return snap.docs.map((d) => d.data() as IndexEntry);
}

/** Creates the parent documents, which account deletion needs in order to find the files. */
function setParents(batch: ReturnType<typeof writeBatch>, f: Firestore, uid: string, e: IndexEntry) {
  const classRef = doc(f, "users", uid, "classes", e.classId);
  batch.set(classRef, { id: e.classId }, { merge: true });
  batch.set(doc(classRef, "topics", e.topicSlug), { slug: e.topicSlug }, { merge: true });
}

export function saveVaultItems(
  uid: string,
  drafts: VaultDraft[],
  ignoreCap = false
): Promise<Result<SaveCounts & { blockedByBacklog: number }>> {
  return attempt(async (f) => {
    const now = new Date().toISOString();
    const existing = await readIndex(f, uid);
    const { writes, counts } = await planSave(drafts, existing, now);
    let room = ignoreCap ? Number.POSITIVE_INFINITY : checkBacklog(existing).roomLeft;
    let blockedByBacklog = 0;
    const allowed = writes.filter((w) => {
      if (w.previous || w.entry.classId !== UNASSIGNED) return true;
      if (room > 0) return room-- > 0;
      blockedByBacklog++;
      counts.addedCount--;
      return false;
    });

    // Up to 5 writes per item, so 50 items stay far below the 500-write and request-size limits.
    for (let start = 0; start < allowed.length; start += 50) {
      const batch = writeBatch(f);
      for (const { draft, entry, previous } of allowed.slice(start, start + 50)) {
        const { topic: _topic, classId: _classId, ...rest } = draft;
        void _topic;
        void _classId;
        const file: VaultFile = {
          ...rest,
          text: draft.text.slice(0, MAX_TEXT_CHARS),
          truncated: draft.text.length > MAX_TEXT_CHARS,
          id: entry.fileId,
          classId: entry.classId,
          topicSlug: entry.topicSlug,
          contentHash: entry.contentHash,
          decayState: "fresh",
          difficultyTier: "foundational",
          createdAt: entry.createdAt,
          updatedAt: now,
          ...(entry.removed ? { removed: entry.removed } : {}),
        };
        if (previous && (previous.classId !== entry.classId || previous.topicSlug !== entry.topicSlug)) {
          batch.delete(fileRef(f, uid, previous));
        }
        setParents(batch, f, uid, entry);
        batch.set(fileRef(f, uid, entry), file);
        batch.set(doc(indexCol(f, uid), entry.fileId), entry);
      }
      await settleWrite(batch.commit());
    }
    return { ...counts, blockedByBacklog };
  });
}

/** A move made by the person. Later syncs keep it. */
export function moveToClass(uid: string, fileId: string, classId: string): Promise<Result<void>> {
  return attempt(async (f) => {
    const snap = await getDoc(doc(indexCol(f, uid), fileId));
    if (!snap.exists()) throw new Error("That item no longer exists.");
    const entry = snap.data() as IndexEntry;
    const next: IndexEntry = { ...entry, classId, manualClassId: classId };
    const file = await getDoc(fileRef(f, uid, entry));
    if (!file.exists()) throw new Error("That item no longer exists.");
    const batch = writeBatch(f);
    if (entry.classId !== classId) batch.delete(fileRef(f, uid, entry));
    setParents(batch, f, uid, next);
    batch.set(fileRef(f, uid, next), { ...(file.data() as VaultFile), classId, updatedAt: new Date().toISOString() });
    batch.set(doc(indexCol(f, uid), fileId), next);
    await settleWrite(batch.commit());
  });
}

export function deleteFile(uid: string, file: VaultFile): Promise<Result<void>> {
  return attempt(async (f) => {
    const batch = writeBatch(f);
    batch.delete(fileRef(f, uid, { classId: file.classId, topicSlug: file.topicSlug, fileId: file.id }));
    // The index entry stays as a marker, so the next sync doesn't bring the item back.
    batch.set(doc(indexCol(f, uid), file.id), { removed: "deleted" }, { merge: true });
    await settleWrite(batch.commit());
  });
}

/** Classroom sources the person deleted from the Vault. */
export function deletedSources(uid: string): Promise<Result<Set<string>>> {
  return attempt(async (f) => {
    const gone = (await readIndex(f, uid)).filter((e) => e.removed === "deleted");
    return new Set(gone.flatMap((e) => (e.externalSourceId ? [e.externalSourceId] : [])));
  });
}

/** Puts synced items on the Removed list, or takes them off, by their Classroom source. */
export function setUnrelated(uid: string, changes: Map<string, boolean>): Promise<Result<number>> {
  return attempt(async (f) => {
    const entries = (await readIndex(f, uid)).filter((e) => {
      const unrelated = e.externalSourceId ? changes.get(e.externalSourceId) : undefined;
      if (unrelated === undefined || e.keep || e.removed === "deleted") return false;
      return unrelated !== (e.removed === "unrelated");
    });
    for (let start = 0; start < entries.length; start += 200) {
      const batch = writeBatch(f);
      for (const e of entries.slice(start, start + 200)) {
        const removed = changes.get(e.externalSourceId!) ? "unrelated" : null;
        batch.update(fileRef(f, uid, e), { removed });
        batch.update(doc(indexCol(f, uid), e.fileId), { removed });
      }
      await settleWrite(batch.commit());
    }
    return entries.filter((e) => changes.get(e.externalSourceId!)).length;
  });
}

export function restoreFile(uid: string, file: VaultFile): Promise<Result<void>> {
  return attempt(async (f) => {
    const batch = writeBatch(f);
    batch.update(fileRef(f, uid, { classId: file.classId, topicSlug: file.topicSlug, fileId: file.id }), { removed: null });
    batch.update(doc(indexCol(f, uid), file.id), { removed: null, keep: true });
    await settleWrite(batch.commit());
  });
}

export function fetchClassFiles(uid: string, classId: string, cached = false): Promise<Result<VaultFile[]>> {
  return attempt(async (f) => {
    const read = cached ? getDocsFromCache : getDocs;
    const topics = await read(collection(f, "users", uid, "classes", classId, "topics"));
    const snaps = await Promise.all(topics.docs.map((t) => read(collection(t.ref, "files"))));
    return snaps.flatMap((s) => s.docs.map((d) => d.data() as VaultFile));
  });
}

/** Stores a Cold Gate result on the files that were drilled. */
export function recordDrill(uid: string, files: VaultFile[], confidenceScore: number, flagged: boolean): Promise<Result<void>> {
  return attempt(async (f) => {
    const batch = writeBatch(f);
    const lastDrilledAt = new Date().toISOString();
    for (const file of files) {
      batch.update(fileRef(f, uid, { classId: file.classId, topicSlug: file.topicSlug, fileId: file.id }), {
        confidenceScore,
        lastDrilledAt,
        drillStreak: nextDrillStreak(file, !flagged),
        decayState: flagged ? "overdue" : "fresh",
        unassistedCheckRequired: flagged,
      });
    }
    await settleWrite(batch.commit());
  });
}
