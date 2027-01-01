import { describe, expect, it, vi } from "vitest";
import { createEmptyCard, Rating, State, type Card } from "ts-fsrs";
import { memoryOf, scheduleAdaptiveReview } from "@/lib/adaptiveReview";
import { plusDays, reviewCard, type CardGrade, type StudyCard } from "@/lib/cards";

// Records the scheduler that lib/adaptiveReview.ts builds, so tests use that exact instance.
const made = vi.hoisted(() => [] as Array<{ config: unknown; model: unknown }>);
vi.mock("ts-fsrs", async (importOriginal) => {
  const real = await importOriginal<typeof import("ts-fsrs")>();
  return {
    ...real,
    fsrs: (config: Parameters<typeof real.fsrs>[0]) => {
      const model = real.fsrs(config);
      made.push({ config, model });
      return model;
    },
  };
});
const production = made[0];
const model = production.model as ReturnType<typeof import("ts-fsrs").fsrs>;

const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const reload = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const fresh: StudyCard = { id: "a", course_id: "c", question: "q", answer: "a", interval_days: 0, due: "2026-01-01", last: null };
const SAVED_FIELDS = ["difficulty", "lapses", "lastGrade", "lastReviewed", "reps", "stability"];

describe("the production configuration", () => {
  it("is what these tests assume", () => {
    expect(made).toHaveLength(1);
    expect(production.config).toEqual({ request_retention: 0.9, maximum_interval: 60, enable_fuzz: false, enable_short_term: false });
  });

  it("runs FSRS-6, which has 21 weights (FSRS-7 has 34)", () => {
    expect(model.parameters.w).toHaveLength(21);
  });

  it("returns Review from every input state and rating, ignoring state, steps, due and scheduled days", () => {
    const ratings = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as const;
    const start = toDate("2026-01-01");
    for (const rating of ratings) {
      expect(model.next(createEmptyCard(start), start, rating).card.state).toBe(State.Review);
    }
    for (const [stability, difficulty] of [[0.2, 9.5], [3, 5], [50, 1.5]]) {
      const base: Card = { ...createEmptyCard(start), stability, difficulty, reps: 4, lapses: 1, last_review: start, state: State.Review };
      for (const elapsed of [0, 1, 30, 400]) {
        const now = toDate(plusDays("2026-01-01", elapsed));
        for (const rating of ratings) {
          const expected = model.next(base, now, rating).card;
          expect(expected.state).toBe(State.Review);
          for (const state of [State.Learning, State.Review, State.Relearning]) {
            const other: Card = { ...base, state, learning_steps: 3, scheduled_days: 999, due: toDate("2030-01-01") };
            expect(model.next(other, now, rating).card).toEqual(expected);
          }
        }
      }
    }
  });
});

/** when: "due", or days after the previous review. counts: whether FSRS should see this review. */
type Step = [grade: CardGrade, when: "due" | number, counts: boolean];
const history = (name: string, lapses: number, steps: Step[]) => ({ name, lapses, steps });

const histories = [
  history("first-time failure, then recovery", 0, [["MISSED", 0, true], ["GOT", "due", true], ["GOT", "due", true]]),
  history("repeated failures on separate days", 2, [["MISSED", 0, true], ["MISSED", 1, true], ["PARTLY", 1, true], ["GOT", "due", true], ["GOT", "due", true]]),
  history("lapse after learning, then recovery", 1, [["GOT", 0, true], ["GOT", "due", true], ["MISSED", "due", true], ["GOT", "due", true], ["GOT", "due", true]]),
  history("repeated lapses", 3, [["GOT", 0, true], ["MISSED", "due", true], ["MISSED", 1, true], ["GOT", "due", true], ["PARTLY", "due", true], ["GOT", "due", true]]),
  history("very late success", 1, [["GOT", 0, true], ["MISSED", 1, true], ["GOT", 200, true]]),
  history("same day: success then failure", 1, [["GOT", 0, true], ["GOT", "due", true], ["GOT", "due", true], ["MISSED", 0, true], ["GOT", "due", true]]),
  history("same day: failure then success", 1, [["GOT", 0, true], ["MISSED", "due", true], ["GOT", 0, false], ["GOT", "due", true]]),
  history("same day: repeated failures", 1, [["GOT", 0, true], ["MISSED", "due", true], ["MISSED", 0, false], ["PARTLY", 0, false], ["GOT", 0, false], ["GOT", "due", true]]),
  history("first day: success then failure", 1, [["GOT", 0, true], ["MISSED", 0, true], ["GOT", "due", true]]),
  history("success before the due date", 0, [["GOT", 0, true], ["GOT", 1, false], ["GOT", "due", true]]),
];

describe("saved cards schedule like an unbroken FSRS card", () => {
  it.each(histories)("$name", ({ lapses, steps }) => {
    let card = fresh;
    let day = fresh.due;
    let reference = createEmptyCard(toDate(day));
    let reviews = 0;
    // The mistake-recovery policy, tracked from the answers alone rather than read back from the card.
    let mistake: StudyCard["mistake"];

    for (const [grade, when, counts] of steps) {
      day = when === "due" ? card.due : plusDays(day, when);
      const before = card;
      const result = reviewCard(card, grade, day);
      card = reload(result);
      // Firestore setDoc rejects undefined values by default, and JSON would silently drop them.
      expect(card).toStrictEqual(result);

      // A failure (re)opens the mistake. Two successful days after it clear it.
      if (grade !== "GOT") {
        mistake = { day, right: [] };
      } else if (mistake && day > mistake.day && !mistake.right.includes(day)) {
        const right = [...mistake.right, day];
        mistake = right.length >= 2 ? undefined : { ...mistake, right };
      }
      expect(card.mistake).toStrictEqual(mistake);

      if (counts) {
        reference = model.next(reference, toDate(day), grade === "GOT" ? Rating.Good : Rating.Again).card;
        reviews++;
      }

      // Exactly these fields are saved, and reading them back changes nothing.
      expect(Object.keys(card.learning!).sort()).toEqual(SAVED_FIELDS);
      expect(memoryOf(card)).toStrictEqual(card.learning);

      const saved = card.learning!;
      expect([saved.stability, saved.difficulty, saved.reps, saved.lapses]).toEqual([reference.stability, reference.difficulty, reference.reps, reference.lapses]);
      expect(toDate(saved.lastReviewed)).toEqual(reference.last_review);

      if (counts) {
        expect(saved.lastGrade).toBe(grade);
        expect(card.last).toBe(grade);
        // A failure comes back the next day. A pass uses the FSRS date, unless the mistake is still open.
        const tomorrow = plusDays(day, 1);
        const scheduled = grade === "GOT" ? reference.due.toISOString().slice(0, 10) : tomorrow;
        expect(card.due).toBe(mistake && scheduled > tomorrow ? tomorrow : scheduled);
        // The recovery cap moves only the due date: interval_days keeps the scheduled gap.
        expect(card.interval_days).toBe((Date.parse(scheduled) - Date.parse(day)) / 86_400_000);
      } else {
        expect([card.learning, card.due, card.interval_days]).toEqual([before.learning, before.due, before.interval_days]);
        const failedBefore = before.last !== "GOT";
        expect(card.last).toBe(grade !== "GOT" ? grade : failedBefore ? before.last : "GOT");
      }
    }

    expect([card.learning!.reps, card.learning!.lapses]).toEqual([reviews, lapses]);
  });
});

describe("restoring", () => {
  // Every value differs from what memoryOf would guess from the rest of the card.
  const learning = { stability: 12.5, difficulty: 7.25, reps: 9, lapses: 4, lastReviewed: "2026-03-01", lastGrade: "PARTLY" as const };
  const card: StudyCard = { ...fresh, interval_days: 14, due: "2026-03-20", last: "GOT", misses: 1, learning };

  it("returns every saved value as it was", () => {
    expect(memoryOf(reload(card))).toStrictEqual(learning);
  });

  // Same-day guard in the scheduler itself, without the due-date check in lib/cards.ts.
  it.each([
    ["MISSED", "GOT"],
    ["MISSED", "MISSED"],
    ["PARTLY", "MISSED"],
    ["GOT", "GOT"],
  ] as const)("leaves memory alone for %s then %s on one day", (first, second) => {
    const one = scheduleAdaptiveReview(undefined, first, "2026-01-01");
    const two = scheduleAdaptiveReview(reload(one.state), second, "2026-01-01");
    expect(two.state).toStrictEqual(one.state);
  });

  it.each(["MISSED", "PARTLY"] as const)("scheduler: %s overrides an earlier success, once", (failure) => {
    const day = "2026-01-01";
    const got = scheduleAdaptiveReview(undefined, "GOT", day);
    const failed = scheduleAdaptiveReview(reload(got.state), failure, day);

    const passed = model.next(createEmptyCard(toDate(day)), toDate(day), Rating.Good).card;
    const expected = model.next(passed, toDate(day), Rating.Again).card;
    expect(failed.state).toStrictEqual({
      stability: expected.stability, difficulty: expected.difficulty, reps: 2, lapses: 1, lastReviewed: day, lastGrade: failure,
    });
    expect(failed.intervalDays).toBe(1);

    let state = failed.state;
    for (const later of ["GOT", "MISSED", "PARTLY", "GOT"] as const) {
      const next = scheduleAdaptiveReview(reload(state), later, day);
      expect(next.state).toStrictEqual(failed.state);
      expect(next.intervalDays).toBe(1);
      state = next.state;
    }
  });

  it("reviewCard: a failure after a success counts once and later answers that day don't erase it", () => {
    const learned = reload(reviewCard(fresh, "GOT", "2026-01-01"));
    const day = learned.due;
    const got = reload(reviewCard(learned, "GOT", day));
    const missed = reload(reviewCard(got, "MISSED", day));
    expect(got.learning!.lapses).toBe(0);
    expect(missed.learning).toMatchObject({ reps: got.learning!.reps + 1, lapses: 1, lastGrade: "MISSED", lastReviewed: day });
    expect(missed.learning!.stability).toBeLessThan(got.learning!.stability);
    expect([missed.last, missed.due, missed.interval_days]).toEqual(["MISSED", plusDays(day, 1), 1]);

    let card = missed;
    for (const later of ["GOT", "MISSED", "PARTLY", "GOT"] as const) {
      card = reload(reviewCard(card, later, day));
      expect(card.learning).toStrictEqual(missed.learning);
      expect([card.due, card.interval_days]).toEqual([missed.due, 1]);
      expect(card.last).not.toBe("GOT");
    }
  });
});
