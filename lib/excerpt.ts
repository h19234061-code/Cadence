/** The parts of a long file that mention the guide's topics, in their original order. */
export function relevantExcerpt(text: string, topics: string[], limit: number): string {
  if (text.length <= limit) return text;
  const words = topics.join(" ").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3);
  const parts = (text.match(/[\s\S]{1,800}/g) ?? []).map((part, index) => ({
    part,
    index,
    score: words.filter((w) => part.toLowerCase().includes(w)).length,
  }));
  return parts
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.floor(limit / 800))
    .sort((a, b) => a.index - b.index)
    .map((p) => p.part)
    .join("\n…\n");
}

/** A long text cut into readable parts at line breaks. Nothing is left out. */
export function paginate(text: string, size: number): string[] {
  const pages: string[] = [];
  for (let at = 0; at < text.length; ) {
    let end = Math.min(text.length, at + size);
    const line = end < text.length ? text.lastIndexOf("\n", end) : -1;
    if (line > at + size / 2) end = line + 1;
    pages.push(text.slice(at, end));
    at = end;
  }
  return pages;
}
