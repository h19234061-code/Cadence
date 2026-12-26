import type { MaterialRole, VaultFile } from "./types";

export type RetrievalIntent = "notes" | "revision" | "practice_test";

export interface Retrieval {
  files: VaultFile[];
  rubrics: VaultFile[];
  sourceIds: string[];
  usedFallback: boolean;
  notice: string | null;
  hasUninspectedVisuals: boolean;
}

const PLAN: Record<RetrievalIntent, { primary: MaterialRole; fallback: MaterialRole | null }> = {
  notes: { primary: "notes", fallback: null },
  revision: { primary: "worksheets", fallback: "notes" },
  practice_test: { primary: "past_papers", fallback: "worksheets" },
};

/** One file from each topic in turn. */
function interleave(files: VaultFile[]): VaultFile[] {
  const groups = new Map<string, VaultFile[]>();
  for (const file of files) groups.set(file.topicSlug, [...(groups.get(file.topicSlug) ?? []), file]);
  const out: VaultFile[] = [];
  for (let i = 0; out.length < files.length; i++) {
    for (const group of groups.values()) if (group[i]) out.push(group[i]);
  }
  return out;
}

export function retrieveMaterials(
  all: VaultFile[],
  intent: RetrievalIntent,
  options: { classId: string; topicSlug?: string; submitted?: boolean; limit?: number }
): Retrieval {
  const scoped = all.filter(
    (f) => f.classId === options.classId && (!options.topicSlug || f.topicSlug === options.topicSlug)
  );
  const { primary, fallback } = PLAN[intent];
  let picked = scoped.filter((f) => f.materialRole === primary);
  const usedFallback = picked.length === 0 && fallback !== null;
  let fallbackUsed = fallback;
  if (usedFallback) picked = scoped.filter((f) => f.materialRole === fallback);
  // A practice test from notes is better than none.
  if (picked.length === 0 && intent === "practice_test") {
    fallbackUsed = "notes";
    picked = scoped.filter((f) => f.materialRole === "notes" && f.sourceType !== "announcement");
  }

  picked.sort((a, b) => a.topicSlug.localeCompare(b.topicSlug) || b.updatedAt.localeCompare(a.updatedAt));
  if (intent === "practice_test") picked = interleave(picked);
  const files = picked.slice(0, options.limit ?? 8);

  const topics = new Set(files.map((f) => f.topicSlug));
  const rubrics = options.submitted
    ? scoped.filter((f) => f.materialRole === "rubrics" && topics.has(f.topicSlug))
    : [];
  const used = [...files, ...rubrics];
  const notice =
    files.length === 0
      ? "No matching material saved yet."
      : usedFallback
        ? `No ${primary.replace("_", " ")} saved, so this uses ${fallbackUsed}.`
        : null;

  return {
    files,
    rubrics,
    sourceIds: used.map((f) => f.id),
    usedFallback: usedFallback && files.length > 0,
    notice,
    hasUninspectedVisuals: used.some((f) => f.visualRefs.length > 0),
  };
}
