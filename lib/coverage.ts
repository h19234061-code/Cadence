/** Checks each line of the study guide against your files and card answers. No AI, so it's approximate. */
import type { StudyCard } from "@/lib/cards";

export type PointStatus = "no material" | "not practised" | "shaky" | "solid";

const IGNORE = new Set(["able", "know", "understand", "explain", "define", "describe", "identify", "list", "give", "the", "and", "with", "from", "that", "their", "them", "what", "how", "student", "should", "will", "between"]);

const words = (text: string) =>
  (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
    .filter((w) => !IGNORE.has(w) && (w.length >= 4 || /\d/.test(w)))
    .map((w) => w.replace(/s$/, ""));

const plain = (text: string) => (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(" ");

/** The lines under each topic's heading in the guide. A topic with none is its own single point. */
export function guidePoints(guide: string, topics: Array<{ id: string; name: string }>): Map<string, string[]> {
  const points = new Map<string, string[]>(topics.map((t) => [t.id, []]));
  let current = "";
  for (const raw of guide.split("\n")) {
    const line = raw.replace(/^[\s•●▪◦*–—-]+/, "").trim();
    const flat = plain(line);
    if (!flat) continue;
    const heading = topics.find((t) => {
      const name = plain(t.name);
      return flat === name || flat.includes(name) || (flat.length > 8 && name.includes(flat));
    });
    if (heading) current = heading.id;
    else if (/^(topic|chapter|unit|module|chapitre|unité)\b/i.test(line)) current = "";
    else if (current && words(line).length > 0 && line.length <= 200) points.get(current)!.push(line);
  }
  for (const t of topics) if (points.get(t.id)!.length === 0) points.set(t.id, [t.name]);
  return points;
}

/** True when most of the point's main words are in the text. */
function covers(text: string, point: string): boolean {
  const wanted = words(point);
  const have = new Set(words(text));
  return wanted.length > 0 && wanted.filter((w) => have.has(w)).length / wanted.length >= 0.6;
}

export function pointStatus(point: string, fileTexts: string[], cards: StudyCard[]): PointStatus {
  const about = cards.filter((c) => covers(`${c.question} ${c.answer} ${c.source ?? ""}`, point));
  if (about.length === 0 && !covers(fileTexts.join("\n"), point)) return "no material";
  const answered = about.filter((c) => c.last);
  if (answered.length === 0) return "not practised";
  return answered.every((c) => c.last === "GOT" && !c.mistake) ? "solid" : "shaky";
}
