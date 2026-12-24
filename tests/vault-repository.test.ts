import { beforeEach, describe, expect, it, vi } from "vitest";
import { HARD_CAP } from "@/features/vault/backlog";
import { stripVisuals } from "@/features/vault/text";
import { UNASSIGNED, type IndexEntry, type VaultDraft, type VaultFile } from "@/features/vault/types";

interface StoredDoc {
  path: string;
  data: Record<string, unknown>;
}

const store = new Map<string, Record<string, unknown>>();

function docPath(segments: string[]): string {
  return segments.join("/");
}

vi.mock("@/lib/firebase", () => ({
  db: { __mock: true },
}));

vi.mock("firebase/firestore", () => {
  return {
    collection: (_f: unknown, ...segments: string[]) => ({
      __path: docPath(segments),
    }),
    doc: (parentOrDb: { __path?: string }, ...segments: string[]) => ({
      __path: parentOrDb.__path ? `${parentOrDb.__path}/${docPath(segments)}` : docPath(segments),
    }),
    getDoc: async (ref: { __path: string }) => {
      const data = store.get(ref.__path);
      return {
        exists: () => data !== undefined,
        data: () => data,
      };
    },
    getDocs: async (colRef: { __path: string }) => {
      const prefix = `${colRef.__path}/`;
      const docs: Array<{ id: string; ref: { __path: string }; data: () => Record<string, unknown> }> = [];
      for (const [path, data] of store.entries()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (!rest.includes("/")) {
          docs.push({ id: rest, ref: { __path: path }, data: () => data });
        }
      }
      return { docs };
    },
    writeBatch: () => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: { __path: string }, data: Record<string, unknown>, options?: { merge?: boolean }) => {
          ops.push(() => {
            if (options?.merge) {
              store.set(ref.__path, { ...(store.get(ref.__path) ?? {}), ...data });
            } else {
              store.set(ref.__path, { ...data });
            }
          });
        },
        update: (ref: { __path: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            const existing = store.get(ref.__path);
            if (!existing) throw new Error(`Missing document at ${ref.__path}`);
            store.set(ref.__path, { ...existing, ...data });
          });
        },
        delete: (ref: { __path: string }) => {
          ops.push(() => {
            store.delete(ref.__path);
          });
        },
        commit: async () => {
          for (const op of ops) op();
        },
      };
    },
  };
});

import { moveToClass, recordDrill, saveVaultItems } from "@/features/vault/repository";

const uid = "user_1";

const listStored = (prefix: string): StoredDoc[] =>
  [...store.entries()]
    .filter(([path]) => path.startsWith(prefix))
    .map(([path, data]) => ({ path, data }));

describe("vault repository", () => {
  beforeEach(() => {
    store.clear();
  });

  it("strips image/base64 payloads before writing to Firestore and preserves visualRefs metadata", async () => {
    const clean = stripVisuals(
      ["Figure 1: Cell wall\n![cell](data:image/png;base64,iVBORw0KGgoAAAANS)", `Diagram 2: Membrane\n${"B".repeat(520)}`],
      "cell-notes.pdf"
    );
    const draft: VaultDraft = {
      title: "Cell notes",
      text: clean.text,
      classId: "bio101",
      topic: "Cell Biology",
      sourceType: "pdf",
      materialRole: "notes",
      visualRefs: clean.visualRefs,
      schedule: null,
      scope: "",
      externalSourceId: null,
    };

    const res = await saveVaultItems(uid, [draft]);
    expect(res).toEqual({ ok: true, value: { addedCount: 1, updatedCount: 0, skippedDuplicates: 0, blockedByBacklog: 0 } });

    const writtenFiles = listStored(`users/${uid}/classes/bio101/topics/cell-biology/files/`);
    expect(writtenFiles).toHaveLength(1);
    const serialized = JSON.stringify(writtenFiles[0].data);
    expect(serialized).not.toContain("data:image");
    expect(serialized).not.toContain("base64");
    expect(serialized).not.toContain("iVBORw0KGgo");
    const file = writtenFiles[0].data as unknown as VaultFile;
    expect(file.visualRefs).toHaveLength(4);
    expect(file.visualRefs[0]).toMatchObject({ pageNumber: 1, captionOrLabel: "Figure 1: Cell wall", sourceHint: "cell-notes.pdf" });
  });

  it("enforces two-tier dedup and keeps manual class moves across re-syncs", async () => {
    const draft: VaultDraft = {
      title: "Midterm guide",
      text: "Review chapters 1-4",
      classId: UNASSIGNED,
      topic: "Review",
      sourceType: "announcement",
      materialRole: "notes",
      visualRefs: [],
      schedule: null,
      scope: "",
      externalSourceId: "gc_ann_1",
    };

    const first = await saveVaultItems(uid, [draft]);
    expect(first.ok && first.value.addedCount).toBe(1);

    const indexDocs = listStored(`users/${uid}/vaultIndex/`);
    expect(indexDocs).toHaveLength(1);
    const fileId = (indexDocs[0].data as unknown as IndexEntry).fileId;

    const moved = await moveToClass(uid, fileId, "math201");
    expect(moved.ok).toBe(true);
    expect(store.has(`users/${uid}/classes/unassigned/topics/review/files/${fileId}`)).toBe(false);
    expect(store.has(`users/${uid}/classes/math201/topics/review/files/${fileId}`)).toBe(true);

    // Identical content on same externalSourceId is skipped without touching moved file.
    const dup = await saveVaultItems(uid, [draft]);
    expect(dup).toEqual({ ok: true, value: { addedCount: 0, updatedCount: 0, skippedDuplicates: 1, blockedByBacklog: 0 } });

    // Updated content on same externalSourceId supersedes in place under manual classId.
    const updated = await saveVaultItems(uid, [{ ...draft, text: "Review chapters 1-5" }]);
    expect(updated).toEqual({ ok: true, value: { addedCount: 0, updatedCount: 1, skippedDuplicates: 0, blockedByBacklog: 0 } });
    const updatedFile = store.get(`users/${uid}/classes/math201/topics/review/files/${fileId}`) as unknown as VaultFile;
    expect(updatedFile.text).toBe("Review chapters 1-5");
    expect(updatedFile.classId).toBe("math201");
  });

  it("blocks only new unassigned items at HARD_CAP, never named-class uploads, and supports snooze ignoreCap", async () => {
    for (let i = 0; i < HARD_CAP; i++) {
      const entry: IndexEntry = {
        fileId: `u_${i}`,
        classId: UNASSIGNED,
        topicSlug: "general",
        contentHash: `h_${i}`,
        externalSourceId: null,
        manualClassId: null,
        createdAt: "2026-12-20T00:00:00Z",
      };
      store.set(`users/${uid}/vaultIndex/${entry.fileId}`, entry as unknown as Record<string, unknown>);
    }

    const unassignedDraft: VaultDraft = {
      title: "Overflow item",
      text: "Uncategorized paste",
      classId: null,
      topic: "General",
      sourceType: "email_paste",
      materialRole: "notes",
      visualRefs: [],
      schedule: null,
      scope: "",
      externalSourceId: null,
    };
    const blocked = await saveVaultItems(uid, [unassignedDraft]);
    expect(blocked).toEqual({
      ok: true,
      value: { addedCount: 0, updatedCount: 0, skippedDuplicates: 0, blockedByBacklog: 1 },
    });

    const namedDraft: VaultDraft = {
      ...unassignedDraft,
      title: "Named class item",
      text: "Physics kinematics lecture notes",
      classId: "phys101",
    };
    const allowedNamed = await saveVaultItems(uid, [namedDraft]);
    expect(allowedNamed).toEqual({
      ok: true,
      value: { addedCount: 1, updatedCount: 0, skippedDuplicates: 0, blockedByBacklog: 0 },
    });

    const snoozed = await saveVaultItems(uid, [unassignedDraft], true);
    expect(snoozed).toEqual({
      ok: true,
      value: { addedCount: 1, updatedCount: 0, skippedDuplicates: 0, blockedByBacklog: 0 },
    });
  });

  it("records Cold Gate drill scores and flags missed topics", async () => {
    const file: VaultFile = {
      id: "f_drill",
      title: "Sheet 1",
      text: "Problems",
      classId: "c1",
      topicSlug: "integrals",
      sourceType: "notes",
      materialRole: "worksheets",
      visualRefs: [],
      schedule: null,
      scope: "",
      externalSourceId: null,
      contentHash: "h",
      truncated: false,
      decayState: "fresh",
      difficultyTier: "foundational",
      createdAt: "2026-12-20T00:00:00Z",
      updatedAt: "2026-12-20T00:00:00Z",
    };
    store.set(`users/${uid}/classes/c1/topics/integrals/files/f_drill`, file as unknown as Record<string, unknown>);

    const res = await recordDrill(uid, [file], 0.5, true);
    expect(res.ok).toBe(true);
    const saved = store.get(`users/${uid}/classes/c1/topics/integrals/files/f_drill`) as unknown as VaultFile;
    expect(saved.confidenceScore).toBe(0.5);
    expect(saved.decayState).toBe("overdue");
    expect(saved.unassistedCheckRequired).toBe(true);
  });
});
