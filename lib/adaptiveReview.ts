/**
 * Memory model for study cards: FSRS-6 through ts-fsrs, with its published default weights.
 * Days are calendar days (YYYY-MM-DD). This file only tracks memory; lib/cards.ts decides
 * when a card is due.
 */
import { createEmptyCard, fsrs, Rating, State, type Card } from "ts-fsrs";
import type { CardGrade, StudyCard } from "@/lib/cards";

export interface AdaptiveReviewState {
  /** Days until the chance of recalling the card falls to about 90%. */
  stability: number;
  /** 1 (easy) to 10 (hard). */
  difficulty: number;
  reps: number;
  /** Days on which you failed it after having learned it. */
  lapses: number;
  lastReviewed: string;
  lastGrade: CardGrade;
}

/** The longest gap between reviews, in days. */
export const MAX_INTERVAL_DAYS = 60;

const model = fsrs({
  request_retention: 0.9,
  maximum_interval: MAX_INTERVAL_DAYS,
  enable_fuzz: false,
  // Cards are scheduled by the day, so there are no minute-long learning steps.
  enable_short_term: false,
});

const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const shift = (day: string, days: number) => new Date(toDate(day).getTime() + days * 86_400_000).toISOString().slice(0, 10);

/** "Partly" means the recall was incomplete, so it counts as a failure, not as FSRS's "Hard" pass. */
export const recalled = (grade: CardGrade | null | undefined) => grade === "GOT";

const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** The first version of this field, from before FSRS. */
interface EarlierState {
  stabilityDays?: number;
  difficulty?: number;
  successfulReviews?: number;
  lapses?: number;
  lastReviewed?: string;
  lastGrade?: CardGrade;
}

/**
 * The memory state of a saved card. Cards from before FSRS are estimated from what they already
 * hold. Nothing is written back until the card is next reviewed, so due dates don't move.
 * Undefined means never reviewed.
 */
export function memoryOf(card: StudyCard): AdaptiveReviewState | undefined {
  const saved = card.learning as (Partial<AdaptiveReviewState> & EarlierState) | undefined;
  const stability = saved?.stability ?? saved?.stabilityDays;
  if (saved && positive(stability) && saved.lastReviewed) {
    return {
      stability,
      difficulty: positive(saved.difficulty) ? Math.min(10, Math.max(1, saved.difficulty)) : 5,
      reps: saved.reps ?? Math.max(1, (saved.successfulReviews ?? 0) + (saved.lapses ?? 0)),
      lapses: saved.lapses ?? 0,
      lastReviewed: saved.lastReviewed,
      lastGrade: saved.lastGrade ?? card.last ?? "MISSED",
    };
  }
  // An open mistake records real review days. `due` may not: the recovery cap can move it.
  const mistakeDay = card.mistake && [card.mistake.day, ...card.mistake.right].sort().pop();
  if (card.interval_days > 0) {
    // The old gap stands in for stability: it was how long we expected you to remember.
    return {
      stability: card.interval_days,
      difficulty: 5,
      reps: 1,
      lapses: card.misses ?? 0,
      lastReviewed: mistakeDay ?? shift(card.due, -card.interval_days),
      lastGrade: card.last ?? "GOT",
    };
  }
  if (!card.last) return undefined;
  // Reviewed but with no gap: it was missed. It starts like a first failed review.
  return { ...step(undefined, "MISSED", mistakeDay ?? shift(card.due, -1)).state, lapses: card.misses ?? 0 };
}

function step(previous: AdaptiveReviewState | undefined, grade: CardGrade, today: string) {
  // A clock or time-zone change must not produce negative elapsed time.
  const day = previous && previous.lastReviewed > today ? previous.lastReviewed : today;
  const card: Card = previous
    ? {
        ...createEmptyCard(toDate(previous.lastReviewed)),
        stability: previous.stability,
        difficulty: previous.difficulty,
        reps: previous.reps,
        lapses: previous.lapses,
        state: State.Review,
        last_review: toDate(previous.lastReviewed),
      }
    : createEmptyCard(toDate(day));
  const next = model.next(card, toDate(day), recalled(grade) ? Rating.Good : Rating.Again).card;
  const state: AdaptiveReviewState = {
    stability: next.stability,
    difficulty: next.difficulty,
    reps: next.reps,
    lapses: next.lapses,
    lastReviewed: day,
    lastGrade: grade,
  };
  return { state, days: next.scheduled_days };
}

/**
 * One memory update per card per day, except that a failure overrides an earlier success that
 * day. Retrying until you get it right earns nothing, and failing five times in one sitting
 * isn't counted as five separate lapses.
 */
export function scheduleAdaptiveReview(
  previous: AdaptiveReviewState | undefined,
  grade: CardGrade,
  today: string
): { state: AdaptiveReviewState; intervalDays: number } {
  const sameDay = previous && previous.lastReviewed >= today;
  const keep = sameDay && (recalled(grade) || !recalled(previous.lastGrade));
  const { state, days } = keep
    ? { state: previous, days: Math.min(MAX_INTERVAL_DAYS, Math.round(previous.stability)) }
    : step(previous, grade, today);
  // A failure always comes back tomorrow; the weaker memory shows in the gaps after that.
  return { state, intervalDays: recalled(grade) && recalled(state.lastGrade) ? Math.max(1, days) : 1 };
}
