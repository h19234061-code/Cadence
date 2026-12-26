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
