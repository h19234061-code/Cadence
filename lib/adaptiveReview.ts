import type { CardGrade } from "@/lib/cards";

export interface AdaptiveReviewState {
  /** Estimated days a card remains retrievable without another review. */
  stabilityDays: number;
  /** Estimated recall difficulty, from 1 (easy) to 10 (hard). */
  difficulty: number;
  successfulReviews: number;
  lapses: number;
  lastReviewed: string;
  lastGrade: CardGrade;
}

export interface AdaptiveSchedule {
  state: AdaptiveReviewState;
  intervalDays: number;
}

/**
 * A small, explainable adaptive scheduler. It is deliberately not advertised as FSRS:
 * it uses the learner's grade, prior stability, difficulty and lapses to choose a
 * conservative next interval. A same-day repeat never earns a longer interval.
 */
export function scheduleAdaptiveReview(
  previous: AdaptiveReviewState | undefined,
  grade: CardGrade,
  today: string,
  legacyInterval = 0
): AdaptiveSchedule {
  const state: AdaptiveReviewState = previous ?? {
    stabilityDays: Math.max(0, legacyInterval),
    difficulty: 5,
    successfulReviews: 0,
    lapses: 0,
    lastReviewed: "",
    lastGrade: "MISSED",
  };

  if (state.lastReviewed === today) {
    return { state, intervalDays: Math.max(1, Math.round(state.stabilityDays) || 1) };
  }

  const difficulty = Math.max(1, Math.min(10,
    state.difficulty + (grade === "MISSED" ? 1 : grade === "PARTLY" ? 0.35 : -0.2)
  ));

  if (grade === "MISSED") {
    return {
      state: {
        stabilityDays: 0.5,
        difficulty,
        successfulReviews: 0,
        lapses: state.lapses + 1,
        lastReviewed: today,
        lastGrade: grade,
      },
      intervalDays: 1,
    };
  }

  if (grade === "PARTLY") {
    const stabilityDays = Math.max(1, (state.stabilityDays || 1) * 1.35);
    return {
      state: {
        stabilityDays,
        difficulty,
        successfulReviews: 0,
        lapses: state.lapses,
        lastReviewed: today,
        lastGrade: grade,
      },
      intervalDays: Math.max(1, Math.min(14, Math.floor(stabilityDays))),
    };
  }

  const previousStability = state.stabilityDays || 2;
  const growth = state.lastGrade === "GOT" ? 3 - difficulty * 0.1 : 1.4;
  const stabilityDays = Math.min(60, Math.max(2, previousStability * growth));
  return {
    state: {
      stabilityDays,
      difficulty,
      successfulReviews: state.successfulReviews + 1,
      lapses: state.lapses,
      lastReviewed: today,
      lastGrade: grade,
    },
    intervalDays: Math.max(2, Math.round(stabilityDays)),
  };
}
