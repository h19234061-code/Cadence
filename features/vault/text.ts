import type { ParsedSchedule, VisualRef } from "./types";

export const MAX_TEXT_CHARS = 60_000; // at most about 240 KB, well under Firestore's 1 MiB

export type AliasMap = Readonly<Record<string, string>>;

export const DEFAULT_ALIASES: AliasMap = {
  calc: "calculus",
  orgo: "organic-chemistry",
  "org-chem": "organic-chemistry",
  stats: "statistics",
  econ: "economics",
  macro: "macroeconomics",
  micro: "microeconomics",
  bio: "biology",
  chem: "chemistry",
  phys: "physics",
};

function baseSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function toSlug(value: string, aliases: AliasMap = DEFAULT_ALIASES): string {
  const slug = baseSlug(value);
  if (!slug) return "general";
  return Object.hasOwn(aliases, slug) ? aliases[slug] : slug;
}

export function mergeAliases(base: AliasMap, extra: AliasMap): AliasMap {
  const merged: Record<string, string> = { ...base };
  for (const [from, to] of Object.entries(extra)) {
    const key = baseSlug(from);
    const target = toSlug(to, merged);
    if (!key || key === target) continue;
    merged[key] = target;
    for (const [alias, old] of Object.entries(merged)) if (old === key) merged[alias] = target;
  }
  return merged;
}

const IMAGE_PATTERN =
  /!\[([^\]]*)\]\([^)]*\)|<img\b[^>]*>|data:image\/[\w+.-]+;base64,[A-Za-z0-9+/=]+|\[(?:image|diagram|figure)[^\]]*\]|[A-Za-z0-9+/]{500,}={0,2}/gi;
const CAPTION_PATTERN = /^\s*((?:figure|fig\.|diagram|graph|chart)\s*\d+[^\n]{0,120})/gim;

/** Removes embedded images and records where they (and figure captions) were. */
export function stripVisuals(pages: string[], sourceHint: string) {
  const visualRefs: VisualRef[] = [];
  const add = (pageNumber: number | null, label: string) => {
    if (visualRefs.length >= 100) return;
    visualRefs.push({ id: `v${visualRefs.length + 1}`, pageNumber, captionOrLabel: label.slice(0, 140), sourceHint });
  };
  const cleaned = pages.map((page, index) => {
    const pageNumber = pages.length > 1 ? index + 1 : null;
    for (const match of page.matchAll(CAPTION_PATTERN)) add(pageNumber, match[1].trim());
    return page.replace(IMAGE_PATTERN, (_match: string, alt: string | undefined) => {
      add(pageNumber, alt?.trim() || "Unlabelled image");
      return " ";
    });
  });
  const full = cleaned.join("\n\n").trim();
  return { text: full.slice(0, MAX_TEXT_CHARS), truncated: full.length > MAX_TEXT_CHARS, visualRefs };
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function contentHash(text: string, schedule: ParsedSchedule | null, scope: string): Promise<string> {
  const normal = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  return sha256(
    JSON.stringify([normal(text), schedule?.date ?? null, schedule?.startTime ?? null, schedule?.endTime ?? null, normal(scope)])
  );
}
