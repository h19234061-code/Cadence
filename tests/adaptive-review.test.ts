import { describe, expect, it } from "vitest";
import { memoryOf, MAX_INTERVAL_DAYS } from "@/lib/adaptiveReview";
import { dueCards, plusDays, reviewCard, reviewReason, studyOrder, type CardGrade, type StudyCard } from "@/lib/cards";

const fresh: StudyCard = { id: "a", course_id: "c", question: "q", answer: "a", interval_days: 0, due: "2026-01-01", last: null };

/** A card learned over three on-time successes, due on `day`. */
function learned(): { card: StudyCard; day: string } {
  let card = fresh;
  let day = fresh.due;
  for (let i = 0; i < 3; i++) {
    card = reviewCard(card, "GOT", day);
    day = card.due;
  }
  return { card, day };
}
const run = (card: StudyCard, ...reviews: Array<[CardGrade, string]>) => reviews.reduce((c, [g, d]) => reviewCard(c, g, d), card);

describe("same-day reviews", () => {
  it("records a miss that follows a success on the same day", () => {
    const { card, day } = learned();
    const got = reviewCard(card, "GOT", day);
    const missed = reviewCard(got, "MISSED", day);
    expect(missed.learning?.lapses).toBe(1);
    expect(missed.learning!.stability).toBeLessThan(got.learning!.stability);
    expect(missed.due).toBe(plusDays(day, 1));
    expect(missed.last).toBe("MISSED");
  });

  it("does not let that failure be forgotten after two good days", () => {
    const { card, day } = learned();
    const clean = run(card, ["GOT", day]);
    const failed = run(card, ["GOT", day], ["MISSED", day]);
    const after = run(failed, ["GOT", plusDays(day, 1)], ["GOT", plusDays(day, 2)]);
    expect(after.mistake).toBeUndefined();
    expect(after.interval_days).toBeLessThan(clean.interval_days);
  });

  it("gives nothing for a retry, and counts one lapse however often it fails that day", () => {
    const { card, day } = learned();
    const missed = reviewCard(card, "MISSED", day);
    for (const grade of ["GOT", "MISSED", "PARTLY"] as const) {
      expect(reviewCard(missed, grade, day).learning).toEqual(missed.learning);
    }
    expect(reviewCard(missed, "GOT", day).last).toBe("MISSED");
    expect(reviewCard(missed, "MISSED", day).misses).toBe(2);
  });

  it("shows the latest failure, and keeps a forced retry at one day", () => {
    const { card, day } = learned();
    const partly = reviewCard(card, "PARTLY", day);
    expect(reviewCard(partly, "MISSED", day).last).toBe("MISSED");
    const forced = reviewCard({ ...partly, due: day }, "GOT", day);
    expect([forced.last, forced.interval_days]).toEqual(["PARTLY", 1]);
  });

  it("gives nothing for a second success, even when the card is made due again that day", () => {
    const got = reviewCard(fresh, "GOT", "2026-01-01");
    const again = reviewCard({ ...got, due: "2026-01-01" }, "GOT", "2026-01-01");
    expect(again.learning).toEqual(got.learning);
    expect(again.due > "2026-01-01").toBe(true);
  });
});

describe("partial recall", () => {
  it("counts as a failure: a lapse, weaker memory, back tomorrow", () => {
    const { card, day } = learned();
    const partly = reviewCard(card, "PARTLY", day);
    const missed = reviewCard(card, "MISSED", day);
    expect(partly.learning?.stability).toBe(missed.learning?.stability);
    expect(partly.learning!.stability).toBeLessThan(card.learning!.stability);
    expect(partly.learning?.lapses).toBe(1);
    expect(partly.interval_days).toBe(1);
  });

  it("never grows the gap, however many times in a row", () => {
    let card = fresh;
    for (let i = 0; i < 10; i++) {
      card = reviewCard(card, "PARTLY", plusDays("2026-02-01", i));
      expect(card.interval_days).toBe(1);
    }
    expect(card.learning!.stability).toBeLessThan(1);
    expect(card.learning?.difficulty).toBeGreaterThan(8);
  });

  it("is not relabelled by a correct retry", () => {
    const partly = reviewCard(fresh, "PARTLY", "2026-01-01");
    expect(reviewCard(partly, "GOT", "2026-01-01").last).toBe("PARTLY");
  });
});

describe("late reviews and interval growth", () => {
  it("credits a success after a long delay more than one on time", () => {
    const { card, day } = learned();
    const early = { ...card, learning: { ...card.learning!, stability: 10 } };
    const onTime = reviewCard(early, "GOT", day);
    const late = reviewCard(early, "GOT", plusDays(day, 180));
    expect(late.learning!.stability).toBeGreaterThan(onTime.learning!.stability);
  });

  it("grows while you keep succeeding and stops at the cap", () => {
    const gaps: number[] = [];
    let card = fresh;
    for (let i = 0; i < 6; i++) {
      card = reviewCard(card, "GOT", card.due);
      gaps.push(card.interval_days);
    }
    expect(gaps).toEqual([3, 14, 57, MAX_INTERVAL_DAYS, MAX_INTERVAL_DAYS, MAX_INTERVAL_DAYS]);
  });

  it("changes nothing for a correct answer before the due date", () => {
    const got = reviewCard(fresh, "GOT", "2026-01-01");
    const early = reviewCard(got, "GOT", "2026-01-02");
    expect([early.due, early.interval_days, early.learning]).toEqual([got.due, got.interval_days, got.learning]);
  });

  it("survives a clock that goes backwards", () => {
    const got = reviewCard(fresh, "GOT", "2026-03-10");
    expect(() => reviewCard(got, "MISSED", "2026-03-09")).not.toThrow();
  });
});

describe("migration", () => {
  const old: StudyCard = { ...fresh, interval_days: 14, due: "2026-03-15", last: "GOT" };

  it("estimates memory without touching the card or its due date", () => {
    const before = structuredClone(old);
    expect(memoryOf(old)).toMatchObject({ stability: 14, lastReviewed: "2026-03-01" });
    expect(dueCards([old], "2026-03-14")).toEqual([]);
    expect(old).toEqual(before);
    expect(reviewCard(old, "GOT", "2026-03-10")).toEqual(old);
  });

  it("builds on the old gap at the next review", () => {
    expect(reviewCard(old, "GOT", "2026-03-15").interval_days).toBeGreaterThan(14);
    const missed = reviewCard(old, "MISSED", "2026-03-15");
    expect(missed.learning!.stability).toBeLessThan(14);
    expect(missed.learning?.lapses).toBe(1);
  });

  it("keeps a never-reviewed card new and a missed card failed", () => {
    expect(memoryOf(fresh)).toBeUndefined();
    const missed = { ...fresh, last: "MISSED" as const, misses: 3 };
    expect(memoryOf(missed)).toMatchObject({ lapses: 3, lastGrade: "MISSED", lastReviewed: "2025-12-31" });
  });

  it("carries over the first version of the field", () => {
    const earlier = { ...old, learning: { stabilityDays: 27, difficulty: 6, successfulReviews: 4, lapses: 2, lastReviewed: "2026-03-01", lastGrade: "GOT" } } as unknown as StudyCard;
    expect(memoryOf(earlier)).toEqual({ stability: 27, difficulty: 6, reps: 6, lapses: 2, lastReviewed: "2026-03-01", lastGrade: "GOT" });
    expect(Number.isFinite(reviewCard(earlier, "GOT", "2026-03-15").learning!.stability)).toBe(true);
  });

  it("falls back to the gap when the saved state is damaged", () => {
    const broken = { ...old, learning: { stability: Number.NaN, lastReviewed: "" } } as unknown as StudyCard;
    expect(memoryOf(broken)?.stability).toBe(14);
  });

  it("survives being saved and loaded", () => {
    const card = reviewCard(old, "GOT", "2026-03-15");
    const loaded = JSON.parse(JSON.stringify(card)) as StudyCard;
    expect(reviewCard(loaded, "MISSED", card.due)).toEqual(reviewCard(card, "MISSED", card.due));
  });
});

describe("exam date and topic colour", () => {
  it("moves a review to before the test, with a matching interval", () => {
    const { card, day } = learned();
    const testDay = plusDays(day, 10);
    const got = reviewCard(card, "GOT", day, testDay);
    expect(got.due).toBe(plusDays(testDay, -1));
    expect(got.interval_days).toBe(9);
    expect(got.learning).toEqual(reviewCard(card, "GOT", day).learning);
  });

  it("uses tomorrow the day before, and ignores a test that has passed", () => {
    expect(reviewCard(fresh, "GOT", "2026-01-01", "2026-01-02").due).toBe("2026-01-02");
    expect(reviewCard(fresh, "GOT", "2026-01-01", "2025-12-01").due).toBe("2026-01-04");
  });

  it("caps red at one day and yellow at three", () => {
    const { card, day } = learned();
    expect(reviewCard({ ...card, mark: "RED" }, "GOT", day).interval_days).toBe(1);
    expect(reviewCard({ ...card, mark: "YELLOW" }, "GOT", day).interval_days).toBe(3);
  });
});

describe("the explanation matches the queue", () => {
  const make = (id: string, over: Partial<StudyCard>): StudyCard => ({ ...fresh, id, due: "2026-01-01", ...over });
  const cards = [
    make("got", { last: "GOT", due: "2025-12-01" }),
    make("new", {}),
    make("partly", { last: "PARTLY" }),
    make("missed", { last: "MISSED" }),
    make("yellow", { mark: "YELLOW", last: "GOT" }),
    make("red", { mark: "RED", last: "GOT" }),
  ];

  it("names the three things the queue sorts by", () => {
    expect(dueCards(cards, "2026-01-01").map((c) => c.id)).toEqual(["red", "yellow", "missed", "partly", "new", "got"]);
    expect([...cards].sort(studyOrder)).toEqual(dueCards(cards, "2026-01-01"));
    expect(reviewReason(cards[0], "2026-01-01")).toBe(
      "Not a red or yellow topic · you got it last time · 31 days overdue. Order: topic colour, then last answer, then longest overdue."
    );
  });

  it("claims no priority for difficulty, which the queue ignores", () => {
    const hard = make("hard", { last: "GOT", learning: { stability: 3, difficulty: 10, reps: 5, lapses: 3, lastReviewed: "2025-12-01", lastGrade: "GOT" } });
    expect(reviewReason(hard, "2026-01-01")).not.toMatch(/difficult|priority/i);
  });

  it("says a failed card is coming round again", () => {
    const missed = reviewCard(fresh, "MISSED", "2026-01-01");
    expect(reviewReason(missed, "2026-01-01")).toContain("earlier today");
  });
});
