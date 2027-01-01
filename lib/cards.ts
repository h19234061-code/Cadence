import { memoryOf, recalled, scheduleAdaptiveReview, MAX_INTERVAL_DAYS, type AdaptiveReviewState } from "@/lib/adaptiveReview";

export type CardGrade = "GOT" | "PARTLY" | "MISSED";

export type TopicMark = "RED" | "YELLOW" | "GREEN";

export interface CardContent {
  question: string;
  /** The key points a correct answer needs. */
  answer: string;
  /** The line of your notes that proves the answer. Cards made before this have none. */
  source?: string;
}

export interface StudyCard extends CardContent {
  id: string;
  course_id: string;
  /** The Vault file it was made from. */
  source_id?: string;
  /** How well you know its topic. Weak topics come back sooner. */
  mark?: TopicMark | null;
  /** Remaking never removes it: you edited it, or it's on the mistake list with no new match. */
  keep?: boolean;
  /** A worksheet question held back from practice until a mock shows it to you. */
  unseen?: boolean;
  /** How many times you've missed it since you last asked about it. */
  misses?: number;
  /** Set when you miss it. Cleared after you get it right on two later days. */
  mistake?: { day: string; right: string[] };
  interval_days: number;
  /** YYYY-MM-DD */
  due: string;
  last: CardGrade | null;
  /** Adaptive review history; older cards are upgraded on their next review. */
  learning?: AdaptiveReviewState;
}

export function plusDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Missed comes back tomorrow, partly after a short gap, got it after a longer one. */
export function reviewCard(card: StudyCard, grade: CardGrade, today: string, testDay?: string): StudyCard {
  const reviewed = trackMistake(schedule(card, grade, today, testDay), grade, today);
  const next = card.unseen ? { ...reviewed, unseen: false } : reviewed;
  return grade === "MISSED" ? { ...next, misses: (card.misses ?? 0) + 1 } : next;
}

/** Keeps a missed question on the mistake list, and coming back daily, until it's proven. */
function trackMistake(card: StudyCard, grade: CardGrade, today: string): StudyCard {
  const { mistake, ...rest } = card;
  let open = grade === "GOT" ? mistake : { day: today, right: [] };
  if (grade === "GOT" && mistake && today > mistake.day && !mistake.right.includes(today)) {
    open = { ...mistake, right: [...mistake.right, today] };
    if (open.right.length >= 2) return rest;
  }
  if (!open) return card;
  const tomorrow = plusDays(today, 1);
  return { ...card, mistake: open, due: card.due > tomorrow ? tomorrow : card.due };
}

function schedule(card: StudyCard, grade: CardGrade, today: string, testDay?: string): StudyCard {
  // A correct answer before the due date is not evidence of durable recall. After a failure it
  // doesn't even change the last answer, so a retry can't paint over it.
  if (recalled(grade) && card.due > today) return card;
  const { state, intervalDays } = scheduleAdaptiveReview(memoryOf(card), grade, today);
  const cap = card.mark === "RED" ? 1 : card.mark === "YELLOW" ? 3 : MAX_INTERVAL_DAYS;
  const gap = Math.max(1, Math.min(intervalDays, cap));
  // A retry that succeeds doesn't replace today's failure.
  const last = recalled(grade) && state.lastReviewed === today && !recalled(state.lastGrade) ? state.lastGrade : grade;
  const next = beforeTest({ ...card, learning: state, last, due: plusDays(today, gap) }, today, testDay);
  return { ...next, interval_days: daysBetween(today, next.due) };
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A review after the test is no use, so it moves to the day before (never earlier than tomorrow). */
export function beforeTest(card: StudyCard, today: string, testDay?: string): StudyCard {
  if (!testDay || testDay <= today || card.due < testDay) return card;
  const dayBefore = plusDays(testDay, -1);
  const tomorrow = plusDays(today, 1);
  const due = dayBefore > tomorrow ? dayBefore : tomorrow;
  return due < card.due ? { ...card, due } : card;
}

/** A topic's colour from your latest answers, once you've answered at least 3 of its cards. */
export function markFromCards(cards: StudyCard[]): TopicMark | null {
  const answered = cards.filter((c) => c.last);
  if (answered.length < 3) return null;
  const score = answered.reduce((sum, c) => sum + (c.last === "GOT" ? 1 : c.last === "PARTLY" ? 0.5 : 0), 0) / answered.length;
  // A few good answers out of many cards don't make a topic green.
  if (score >= 0.8) return answered.length * 2 >= cards.length ? "GREEN" : "YELLOW";
  return score >= 0.5 ? "YELLOW" : "RED";
}

const ORDER: TopicMark[] = ["RED", "YELLOW", "GREEN"];
/** A session rating counts alongside your card answers for this many days. */
const RATING_DAYS = 3;

/** Your own choice wins. A fresh rating can't look better than your answers do. */
export function topicColour(
  topic: { mark?: TopicMark; rated?: { mark: TopicMark; day: string } },
  cards: StudyCard[],
  today: string
): TopicMark | null {
  if (topic.mark) return topic.mark;
  const answers = markFromCards(cards);
  const rated = topic.rated;
  if (!rated) return answers;
  if (today > plusDays(rated.day, RATING_DAYS)) return answers ?? rated.mark;
  return answers && ORDER.indexOf(answers) < ORDER.indexOf(rated.mark) ? answers : rated.mark;
}

/** The card under a new colour. A red one is due now, a yellow one within 3 days. */
export function applyMark(card: StudyCard, mark: TopicMark | null, today: string): StudyCard {
  const latest = mark === "RED" ? today : mark === "YELLOW" ? plusDays(today, 3) : card.due;
  return { ...card, mark, due: card.due < latest ? card.due : latest };
}

const LAST_RANK: Record<CardGrade, number> = { MISSED: 0, PARTLY: 1, GOT: 3 };
const lastRank = (c: StudyCard) => (c.last ? LAST_RANK[c.last] : 2);
const topicRank = (c: StudyCard) => (c.mark === "RED" ? 0 : c.mark === "YELLOW" ? 1 : 2);

/** The one queue order: topic colour, then your last answer, then the longest overdue. */
export function studyOrder(a: StudyCard, b: StudyCard): number {
  return topicRank(a) - topicRank(b) || lastRank(a) - lastRank(b) || a.due.localeCompare(b.due);
}

/** Cards to study now, in study order. */
export function dueCards(cards: StudyCard[], today: string, limit = 25): StudyCard[] {
  return cards
    .filter((c) => c.due <= today)
    .sort(studyOrder)
    .slice(0, limit);
}

/** Says where a card sits in the queue, using only what studyOrder looks at. */
export function reviewReason(card: StudyCard, today: string): string {
  if (card.learning?.lastReviewed === today && card.last && !recalled(card.last)) {
    return "You didn’t fully get this earlier today. A card you retry goes to the end of the round.";
  }
  const topic = ["Red topic", "Yellow topic", "Not a red or yellow topic"][topicRank(card)];
  const answer = card.last
    ? { MISSED: "you missed it last time", PARTLY: "you got it partly last time", GOT: "you got it last time" }[card.last]
    : "not answered yet";
  const late = daysBetween(card.due, today);
  const due = late > 0 ? `${late} day${late === 1 ? "" : "s"} overdue` : late === 0 ? "due today" : "not due yet";
  return `${topic} · ${answer} · ${due}. Order: topic colour, then last answer, then longest overdue.`;
}

/** Keeps only complete cards from what the AI sent, without repeats. */
export function cleanCards(value: unknown, existing: string[] = []): CardContent[] {
  const seen = new Set(existing.map((q) => q.trim().toLowerCase()));
  const out: CardContent[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    const { question, answer, source } = (item ?? {}) as Record<string, unknown>;
    if (typeof question !== "string" || typeof answer !== "string") continue;
    const proof = typeof source === "string" ? source.trim().slice(0, 400) : "";
    const card = { question: question.trim().slice(0, 500), answer: answer.trim().slice(0, 1000), ...(proof ? { source: proof } : {}) };
    const key = card.question.toLowerCase();
    if (!card.question || !card.answer || seen.has(key)) continue;
    seen.add(key);
    out.push(card);
  }
  return out;
}

/** AI requests that automatic card making may use in one day. */
export const DAILY_CARD_CALLS = 20;

/** Counts them on this device. False, and nothing counted, when `calls` more would pass the limit. */
export function takeCardCalls(day: string, calls: number, limit = DAILY_CARD_CALLS): boolean {
  try {
    const saved = JSON.parse(window.localStorage.getItem("cadence_card_calls") ?? "null") as { day: string; used: number } | null;
    const used = saved?.day === day ? saved.used : 0;
    if (used + calls > limit) return false;
    window.localStorage.setItem("cadence_card_calls", JSON.stringify({ day, used: used + calls }));
  } catch {
    // Storage is blocked: the limit of files per visit still applies.
  }
  return true;
}
