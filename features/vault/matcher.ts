import { DEFAULT_ALIASES, toSlug, type AliasMap } from "./text";

export interface ClassProfile {
  id: string;
  name: string;
  aliases: string[];
  externalCourseId?: string;
  topics: string[];
}

export interface Candidate {
  classId: string;
  topicSlug: string | null;
  confidence: number;
  reasons: string[];
}

export function matchClass(
  input: { title: string; text: string; externalCourseId?: string },
  classes: ClassProfile[],
  aliases: AliasMap = DEFAULT_ALIASES
): { candidates: Candidate[]; ambiguous: boolean } {
  const tokens = (value: string) =>
    value.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((t) => toSlug(t, aliases));
  const title = `-${tokens(input.title).join("-")}-`;
  const body = `-${tokens(input.text.slice(0, 5000)).join("-")}-`;
  const has = (haystack: string, phrase: string) => {
    const slug = tokens(phrase).join("-");
    return slug !== "" && haystack.includes(`-${slug}-`);
  };

  const candidates = classes
    .map((c): Candidate => {
      const reasons: string[] = [];
      let score = 0;
      if (input.externalCourseId && c.externalCourseId === input.externalCourseId) {
        score += 1;
        reasons.push("Same Classroom course");
      }
      const names = [c.name, ...c.aliases];
      const inTitle = names.find((n) => has(title, n));
      const inBody = names.find((n) => has(body, n));
      if (inTitle) {
        score += 0.7;
        reasons.push(`Title mentions "${inTitle}"`);
      } else if (inBody) {
        score += 0.5;
        reasons.push(`Text mentions "${inBody}"`);
      }
      const topic = c.topics.find((t) => has(title, t)) ?? c.topics.find((t) => has(body, t));
      if (topic) {
        score += 0.3;
        reasons.push(`Topic "${topic}"`);
      }
      return { classId: c.id, topicSlug: topic ? toSlug(topic, aliases) : null, confidence: Math.min(1, score), reasons };
    })
    .filter((c) => c.confidence > 0)
    .sort((a, b) => b.confidence - a.confidence || a.classId.localeCompare(b.classId));

  const [top, second] = candidates;
  const ambiguous = !top || top.confidence < 0.5 || (second !== undefined && top.confidence - second.confidence < 0.15);
  return { candidates, ambiguous };
}
