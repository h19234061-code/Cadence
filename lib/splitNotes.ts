const PART_CHARS = 19_000;
const MAX_PARTS = 6;

/** Cuts long text into note-sized parts, at a line break where possible. */
export function splitNotes(text: string): { parts: string[]; cut: boolean } {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest && parts.length < MAX_PARTS) {
    let end = Math.min(rest.length, PART_CHARS);
    const line = rest.lastIndexOf("\n", end);
    if (end < rest.length && line > PART_CHARS / 2) end = line;
    parts.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  return { parts, cut: rest.length > 0 };
}
