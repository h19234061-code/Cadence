/** Reads study guide topics and sorts class files into them, without AI. */

const HEADING = /^[\s\-•*]*((?:topic|chapter|unit|lesson|module|chapitre|leçon|unité)\s*\d+)\s*[:.)\-–—]\s*(\S.*)$/i;

/** Lines such as "Topic 2: Naming Compounds". Empty when the guide is written another way. */
export function guideTopics(text: string): string[] {
  const found = new Map<string, string>();
  // Several topics can share one line, separated by ";" or simply following each other.
  for (const line of text.replace(/(?=\b(?:topic|chapter|unit|module|chapitre)\s*\d+\s*:)/gi, "\n").split(/[\n;]/)) {
    const match = HEADING.exec(line.trim());
    if (!match) continue;
    const label = match[1];
    const name = match[2].replace(/[\s.,:]+$/, "").slice(0, 100);
    if (!found.has(label.toLowerCase())) found.set(label.toLowerCase(), `${label}: ${name}`);
  }
  return [...found.values()].slice(0, 30);
}

const COMMON = new Set(["about", "chapter", "from", "into", "lesson", "life", "that", "their", "this", "topic", "unit", "with", "your", "introduction"]);

/** The words that identify a topic, cut down so "Naming" also finds "name". */
function keywords(topic: string): string[] {
  const name = topic.replace(/^(?:topic|chapter|unit|lesson|module|chapitre|leçon|unité)\s*\d+\s*:/i, "");
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 3 && !COMMON.has(w))
    .map((w) => (w.endsWith("ing") && w.length > 5 ? w.slice(0, -3) : w.replace(/s$/, "")));
}

const count = (text: string, word: string) => text.match(new RegExp(`(?<![\\p{L}])${word}`, "gu"))?.length ?? 0;

/** The topic whose number is in the file name, such as as in "Topic 3 slides". -1 when there is none. */
export function titleTopic(title: string, topics: string[]): number {
  const head = title.toLowerCase().replace(/_/g, " ");
  return topics.findIndex((topic) => {
    const number = /^(?:topic|chapter|unit|lesson|module|chapitre|leçon|unité)\s*(\d+)/i.exec(topic)?.[1];
    return Boolean(number) && new RegExp(`\\b(?:topic|chapter|unit|ch|module|chapitre)\\.?\\s*0*${number}(?!\\d)`).test(head);
  });
}

/** Which topics a file is about: named in its title, or mentioned repeatedly inside. */
export function matchTopics(title: string, text: string, topics: string[]): number[] {
  const head = title.toLowerCase().replace(/_/g, " ");
  const body = text.toLowerCase();
  return topics.flatMap((topic, index) => {
    const number = /^(?:topic|chapter|unit|lesson|module|chapitre|leçon|unité)\s*(\d+)/i.exec(topic)?.[1];
    if (number && new RegExp(`\\b(?:topic|chapter|unit|ch|module|chapitre)\\.?\\s*0*${number}(?!\\d)`).test(head)) return [index];
    const words = keywords(topic);
    if (words.length === 0) return [];
    const enough = words.length === 1 ? 3 : 2;
    const hit = words.every((w) => count(head, w) > 0) || words.every((w) => count(body, w) >= enough);
    return hit ? [index] : [];
  });
}
