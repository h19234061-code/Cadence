/** Turns one file into cards part by part, remembering how far it got. */

/** The most text sent for one set of cards, and the most sets for one file. */
export const PART = 40_000;
export const PARTS = 3;

/** `carded` holds the file's version when done, or "version#position" when a part is still to do. */
export function cardStart(carded: string | undefined, hash: string, hasCards: boolean): number | null {
  if (carded === hash) return null;
  if (carded?.startsWith(`${hash}#`)) return Number(carded.slice(hash.length + 1)) || 0;
  // Cards without a note of progress: leave them, so nothing is made twice.
  return hasCards ? null : 0;
}

export const partsLeft = (length: number, start: number) => Math.ceil((Math.min(length, PART * PARTS) - start) / PART);

export async function makeFileCards(
  file: { text: string; contentHash: string },
  start: number,
  makePart: (text: string) => Promise<void>,
  remember: (progress: string) => Promise<void>
): Promise<void> {
  const end = Math.min(file.text.length, PART * PARTS);
  for (let at = start; at < end; at += PART) {
    await makePart(file.text.slice(at, at + PART));
    await remember(at + PART < end ? `${file.contentHash}#${at + PART}` : file.contentHash);
  }
}

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** True when nearly every word of a copied question really is in the worksheet. */
export function inText(question: string, text: string): boolean {
  const have = new Set(words(text));
  const asked = words(question);
  return asked.filter((w) => have.has(w)).length >= asked.length * 0.8;
}
