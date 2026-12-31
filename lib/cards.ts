import { scheduleAdaptiveReview, type AdaptiveReviewState } from "@/lib/adaptiveReview";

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
  /** Evidence-based review history used by the adaptive scheduler. Older cards are upgraded on review. */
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
  // A correct answer before the due date is not evidence of durable recall. A wrong
  // answer still counts, even during a same-day retry.
  if (grade === "GOT" && card.due > today) return card.last === "MISSED" ? card : { ...card, last: grade };

  const result = scheduleAdaptiveReview(card.learning, grade, today, card.interval_days);
  const capped = Math.min(
    result.intervalDays,
    card.mark === "RED" ? 1 : card.mark === "YELLOW" ? 3 : 60
  );
  const next = {
    ...card,
    learning: result.state,
    last: grade,
    interval_days: capped,
    due: plusDays(today, Math.max(1, capped)),
  };
  return beforeTest(next, today, testDay);
}xport type CardGrade = "GOT" | "PARTLY" | "MISSED";

export type TopicMark = "RED" | "YELLOW" | "GREEN";

import { scheduleAdaptiveReview, type AdaptiveReviewState } from "@/lib/adaptiveReview";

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
  /** Evidence-based review history used by the adaptive scheduler. Older cards are upgraded on review. */
  learning?: AdaptiveReviewState;
}

const MAX_GAP = 14;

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
  // Getting it before it's due proves little: cramming, or a retry right after a miss,
  // must not push the card further away.
  if (grade === "GOT" && card.due > today) return card.last === "MISSED" ? card : { ...card, last: grade };
  const gap =
    grade === "MISSED"
      ? 0
      : grade === "PARTLY"
        ? Math.max(1, Math.floor(card.interval_days / 2))
        : Math.min(MAX_GAP, card.interval_days ? Math.ceil(card.interval_days * 2.5) : 2);
  const capped = Math.min(gap, card.mark === "RED" ? 1 : card.mark === "YELLOW" ? 3 : MAX_GAP);
  const next = { ...card, last: grade, interval_days: capped, due: plusDays(today, Math.max(1, capped)) };
  return beforeTest(next, today, testDay);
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

/** Cards to study now: weak ones first, then the longest overdue. */
export function dueCards(cards: StudyCard[], today: string, limit = 25): StudyCard[] {
  const rank = { MISSED: 0, PARTLY: 1, GOT: 3 };
  const of = (c: StudyCard) => (c.last ? rank[c.last] : 2);
  const topic = (c: StudyCard) => (c.mark === "RED" ? 0 : c.mark === "YELLOW" ? 1 : 2);
  return cards
    .filter((c) => c.due <= today)
    .sort((a, b) => topic(a) - topic(b) || of(a) - of(b) || a.due.localeCompare(b.due))
    .slice(0, limit);
}


/** Explains why a due card was selected, so prioritisation is transparent to the learner. */
export function reviewReason(card: StudyCard, today: string): string {
  if (card.mark === "RED") return "This topic is marked as weak, so it is being revisited sooner.";
  if (card.last === "MISSED") return "You missed this recently. Recalling it again helps repair that gap.";
  if (card.last === "PARTLY") return "Your last answer was incomplete, so this card returns sooner.";
  if ((card.learning?.difficulty ?? 0) >= 7) return "This has been a difficult card, so it receives extra review priority.";
  const daysLate = Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${card.due}T00:00:00Z`)) / 86_400_000));
  if (daysLate > 0) return `This review is ${daysLate} day${daysLate === 1 ? "" : "s"} overdue.`;
  return "This card is due for spaced recall to strengthen long-term memory.";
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
