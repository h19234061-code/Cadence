import type { MaterialRole } from "./types";

// First match wins: "Final exam syllabus" is notes, "Midterm homework" is a worksheet.
const RULES: ReadonlyArray<[MaterialRole, RegExp]> = [
  ["rubrics", /\b(rubrics?|mark(ing)? schemes?|answer keys?|bar[eè]me|corrig[eé])(?![a-z])/i],
  ["notes", /\b(slides?|syllabus|lectures?|notes?|study guide|chapter)\b/i],
  ["worksheets", /\b(hw ?\d*|homework|worksheets?|problem sets?|pset ?\d*|exercises?|tutorial|assignment)\b/i],
  ["past_papers", /\b(mid[ ]?terms?|finals?|past papers?|exams?|mock|partiel)\b/i],
];

export function suggestMaterialRole(name: string): MaterialRole {
  const text = name.replace(/[_\-./]+/g, " ");
  return RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? "notes";
}
