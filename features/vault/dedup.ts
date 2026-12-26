import { contentHash, sha256, toSlug } from "./text";
import { UNASSIGNED, type IndexEntry, type SaveCounts, type VaultDraft } from "./types";

export interface PlannedWrite {
  draft: VaultDraft;
  entry: IndexEntry;
  previous: IndexEntry | null; // null means new
}

/** Same content: the first stays. Same source with new content: the newest wins. Drafts are oldest first. */
export async function planSave(drafts: VaultDraft[], existing: IndexEntry[], now: string) {
  const byId = new Map(existing.map((e) => [e.fileId, e]));
  const writes = new Map<string, PlannedWrite>();
  const counts: SaveCounts = { addedCount: 0, updatedCount: 0, skippedDuplicates: 0 };

  for (const draft of drafts) {
    const hash = await contentHash(draft.text, draft.schedule, draft.scope);
    const source = draft.externalSourceId;
    const entries = [...byId.values()];
    const sameSource = source ? entries.find((e) => e.externalSourceId === source) : undefined;
    // Two different sources with the same short text are only duplicates if one of them has no source id.
    const duplicate = sameSource
      ? sameSource.contentHash === hash
      : entries.some(
          (e) => e.contentHash === hash && e.removed !== "deleted" && (!source || !e.externalSourceId)
        );
    // Something you deleted stays deleted when sync sees its source again.
    if (duplicate || sameSource?.removed === "deleted") {
      counts.skippedDuplicates++;
      continue;
    }
    const fileId = sameSource?.fileId ?? (await sha256(source ?? hash)).slice(0, 32);
    const entry: IndexEntry = {
      fileId,
      classId: sameSource?.manualClassId ?? draft.classId ?? sameSource?.classId ?? UNASSIGNED,
      topicSlug: toSlug(draft.topic),
      contentHash: hash,
      externalSourceId: source,
      manualClassId: sameSource?.manualClassId ?? null,
      createdAt: sameSource?.createdAt ?? now,
      ...(sameSource?.removed ? { removed: sameSource.removed } : {}),
      ...(sameSource?.keep ? { keep: true } : {}),
    };
    const pending = writes.get(fileId);
    const previous = pending ? pending.previous : (sameSource ?? null);
    if (!pending) counts[previous ? "updatedCount" : "addedCount"]++;
    writes.set(fileId, { draft, entry, previous });
    byId.set(fileId, entry);
  }
  return { writes: [...writes.values()], counts };
}
