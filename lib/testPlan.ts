import { doc, getDoc, getDocFromCache, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { settleWrite } from "@/lib/settleWrite";
import { isStudyGuide } from "@/lib/classify";
import { guideTopics, matchTopics, titleTopic } from "@/lib/guideTopics";
import type { DeadlineRecord } from "@/lib/firestore";
import type { MaterialRecord } from "@/lib/materials";
import { topicColour, type StudyCard, type TopicMark } from "@/lib/cards";
import type { FileVerdict } from "@/lib/sortWithAi";
import type { ReadyState } from "@/lib/ready";
import { titleSheet } from "@/lib/session";

export interface MockResult {
  day: string;
  score: number;
  total: number;
  byTopic: Array<{ name: string; score: number; total: number }>;
  /** Cards you didn't fully get. */
  missed?: string[];
}

/** A mark you got at school. `topicId` is "" for the whole test. */
export interface RealMark {
  day: string;
  name: string;
  score: number;
  outOf: number;
  topicId: string;
}

/** users/{uid}/test_plans/{deadlineId}: your topics for one test. */
export interface TestPlan {
  /** `mark` is only set when you chose a colour yourself. */
  topics: Array<{ id: string; name: string; mark?: TopicMark; rated?: { mark: TopicMark; day: string } }>;
  /** Files you moved yourself: file id to topic id, or "" for unsorted. */
  placed: Record<string, string>;
  /** Files that already had cards made: file id to the version they were made from. */
  carded: Record<string, string>;
  /** File id to your answer to "is this a worksheet?". */
  sheets?: Record<string, boolean>;
  /** The last day each topic had a finished session. */
  done?: Record<string, string>;
  mocks?: MockResult[];
  marks?: RealMark[];
  /** What you've ticked off in the Ready check. */
  ready?: ReadyState;
  /** What the AI made of each file. `v` says which file and topics it saw, so it isn't asked twice. */
  ai?: Record<string, FileVerdict & { v: string; guided?: boolean }>;
  /** Set once you ask for unchecked cards to be remade. `skipped` files kept their old cards. */
  remake?: { rejected: number; skipped: string[] };
}

/** Tests still to come, nearest first. */
export function upcomingTests(deadlines: DeadlineRecord[], today: string): DeadlineRecord[] {
  return deadlines
    .filter((d) => ["QUIZ", "EXAM", "FINAL"].includes(d.type) && Boolean(d.due_date) && d.due_date >= today)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

/** Topics from the study guides attached to this test only. */
export function topicsForTest(materials: MaterialRecord[], deadlineId: string): TestPlan["topics"] {
  const text = materials
    .filter((m) => m.deadline_ids.includes(deadlineId) && isStudyGuide(m.name))
    .map((m) => m.text)
    .join("\n");
  return guideTopics(text).map((name, i) => ({ id: `t${i}`, name }));
}

export const verdictVersion = (file: { contentHash: string }, topics: TestPlan["topics"]) =>
  `${file.contentHash}:${topics.map((t) => t.id).join()}`;

/** A "no topic" answer given before the AI could see the study guide is asked once more. */
export const needsCheck = (file: { id: string; contentHash: string }, plan: TestPlan) => {
  const seen = plan.ai?.[file.id];
  return seen?.v !== verdictVersion(file, plan.topics) || (seen.topic === "" && !seen.guided);
};

/** Adds the worksheet answer: yours first, then a clear file name, then the AI's. */
export const withSheet = <F extends { id: string; title: string }>(file: F, plan: TestPlan) => ({
  ...file,
  sheet: plan.sheets?.[file.id] ?? titleSheet(file.title) ?? plan.ai?.[file.id]?.sheet,
});

/**
 * The topic each file belongs to: where you put it, the number in its name, where the AI did,
 * or where its words point. The AI alone can't throw out a file whose words match. "" means none.
 */
export function sortFiles(files: Array<{ id: string; title: string; text: string }>, plan: TestPlan): Map<string, string> {
  const names = plan.topics.map((t) => t.name);
  return new Map(
    files.map((file) => {
      const mine = plan.placed[file.id];
      if (mine === "" || plan.topics.some((t) => t.id === mine)) return [file.id, mine];
      const numbered = plan.topics[titleTopic(file.title, names)]?.id;
      if (numbered) return [file.id, numbered];
      const chosen = plan.ai?.[file.id]?.topic;
      if (plan.topics.some((t) => t.id === chosen)) return [file.id, chosen as string];
      return [file.id, plan.topics[matchTopics(file.title, file.text, names)[0]]?.id ?? ""];
    })
  );
}

/** Topics that have files. A session on an empty topic would have nothing in it. All of them when none has. */
export function withMaterial(topics: TestPlan["topics"], where: Map<string, string>): TestPlan["topics"] {
  const used = new Set(where.values());
  const some = topics.filter((t) => used.has(t.id));
  return some.length > 0 ? some : topics;
}

function planDoc(uid: string, deadlineId: string) {
  if (!db) throw new Error("Cloud Firestore is not configured.");
  return doc(db, "users", uid, "test_plans", deadlineId);
}

export async function fetchPlan(uid: string, deadlineId: string, cached = false): Promise<TestPlan | null> {
  const snap = await (cached ? getDocFromCache : getDoc)(planDoc(uid, deadlineId));
  if (!snap.exists()) return null;
  const data = snap.data() as Partial<TestPlan>;
  return { topics: data.topics ?? [], placed: data.placed ?? {}, carded: data.carded ?? {}, done: data.done ?? {}, sheets: data.sheets ?? {}, mocks: data.mocks ?? [], marks: data.marks ?? [], ai: data.ai ?? {}, ready: data.ready ?? {}, ...(data.remake ? { remake: data.remake } : {}) };
}

/** Records one file without overwriting changes made to the rest of the plan meanwhile. */
export async function saveCarded(uid: string, deadlineId: string, fileId: string, hash: string) {
  await settleWrite(setDoc(planDoc(uid, deadlineId), { carded: { [fileId]: hash } }, { merge: true }));
}

/** Writes only these fields. Entries in `placed` and `done` are added to what is already saved. */
export async function savePlanChange(uid: string, deadlineId: string, change: Partial<TestPlan>) {
  await settleWrite(setDoc(planDoc(uid, deadlineId), change, { merge: true }));
}

export async function savePlan(uid: string, deadlineId: string, plan: TestPlan) {
  await settleWrite(setDoc(planDoc(uid, deadlineId), plan));
}

/** The topic's colour, pulled down by a weak school mark until you rate it Well on a later day. */
export function planColour(plan: TestPlan, topic: TestPlan["topics"][number], cards: StudyCard[], today: string): TopicMark | null {
  const colour = topicColour(topic, cards, today);
  if (topic.mark) return colour;
  const mark = [...(plan.marks ?? [])].reverse().find((m) => m.topicId === topic.id || m.topicId === "");
  if (!mark || (topic.rated?.mark === "GREEN" && topic.rated.day > mark.day)) return colour;
  const share = mark.score / mark.outOf;
  if (share < 0.7) return "RED";
  return share < 0.85 && colour !== "RED" ? "YELLOW" : colour;
}
