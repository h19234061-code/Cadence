export type CardGrade = "GOT" | "PARTLY" | "MISSED";

export interface CardContent {
  question: string;
  /** The key points a correct answer needs. */
  answer: string;
}

export interface StudyCard extends CardContent {
  id: string;
  course_id: string;
  interval_days: number;
  /** YYYY-MM-DD */
  due: string;
  last: CardGrade | null;
}

const MAX_GAP = 14;

export function plusDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Missed comes back tomorrow, partly after a short gap, got it after a longer one. */
export function reviewCard(card: StudyCard, grade: CardGrade, today: string): StudyCard {
  const gap =
    grade === "MISSED"
      ? 0
      : grade === "PARTLY"
        ? Math.max(1, Math.floor(card.interval_days / 2))
        : Math.min(MAX_GAP, card.interval_days ? Math.ceil(card.interval_days * 2.5) : 2);
  return { ...card, last: grade, interval_days: gap, due: plusDays(today, Math.max(1, gap)) };
}

/** Cards to study now: weak ones first, then the longest overdue. */
export function dueCards(cards: StudyCard[], today: string, limit = 25): StudyCard[] {
  const rank = { MISSED: 0, PARTLY: 1, GOT: 3 };
  const of = (c: StudyCard) => (c.last ? rank[c.last] : 2);
  return cards
    .filter((c) => c.due <= today)
    .sort((a, b) => of(a) - of(b) || a.due.localeCompare(b.due))
    .slice(0, limit);
}

/** Keeps only complete cards from what the AI sent, without repeats. */
export function cleanCards(value: unknown, existing: string[] = []): CardContent[] {
  const seen = new Set(existing.map((q) => q.trim().toLowerCase()));
  const out: CardContent[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    const { question, answer } = (item ?? {}) as Record<string, unknown>;
    if (typeof question !== "string" || typeof answer !== "string") continue;
    const card = { question: question.trim().slice(0, 500), answer: answer.trim().slice(0, 1000) };
    const key = card.question.toLowerCase();
    if (!card.question || !card.answer || seen.has(key)) continue;
    seen.add(key);
    out.push(card);
  }
  return out;
}
