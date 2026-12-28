/** Swaps a file's old cards for new, source-checked ones without losing your progress. */
import type { CardContent, StudyCard } from "@/lib/cards";

/** Made from a file before source checking, and not yours to protect. */
export const isUnchecked = (c: StudyCard) => Boolean(c.source_id) && !c.source && !c.keep;

// Symbols stay, so "2x+3" and "2x-3" are different questions.
const tidy = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "").replace(/[.?!:]+$/, "");
const words = (text: string) => new Set(text.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));

/** The same question, or the same answer asked in mostly the same words. Strict on purpose. */
export function sameQuestion(a: CardContent, b: CardContent): boolean {
  if (tidy(a.question) === tidy(b.question)) return true;
  if (tidy(a.answer) !== tidy(b.answer)) return false;
  const first = words(a.question);
  const second = words(b.question);
  const shared = [...first].filter((w) => second.has(w)).length;
  return shared >= 0.6 * (first.size + second.size - shared);
}

export interface Swap {
  /** A matching new card takes over the old one's id and progress. */
  updated: StudyCard[];
  fresh: CardContent[];
  removed: string[];
}

/**
 * Null when too few new cards passed: under half as many as they would replace, so the old ones stay.
 * A missed card with no match is kept, so it never drops off the mistake list unproven.
 */
export function planSwap(old: StudyCard[], made: CardContent[]): Swap | null {
  if (made.length === 0 || made.length * 2 < old.length) return null;
  const left = [...old];
  const updated: StudyCard[] = [];
  const fresh: CardContent[] = [];
  for (const content of made) {
    const at = left.findIndex((c) => sameQuestion(c, content));
    if (at < 0) {
      fresh.push(content);
      continue;
    }
    const [match] = left.splice(at, 1);
    const next: StudyCard = { ...match, ...content };
    if (!content.source) delete next.source;
    updated.push(next);
  }
  return {
    updated: [...updated, ...left.filter((c) => c.mistake).map((c) => ({ ...c, keep: true }))],
    fresh,
    removed: left.filter((c) => !c.mistake).map((c) => c.id),
  };
}
