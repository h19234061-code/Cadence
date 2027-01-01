import { describe, expect, it } from "vitest";
import { memoryOf } from "@/lib/adaptiveReview";
import { applyMark, beforeTest, reviewCard, type StudyCard } from "@/lib/cards";

// Cards saved before FSRS have no `learning`.
const base: StudyCard = { id: "a", course_id: "c", question: "q", answer: "a", interval_days: 30, due: "2026-03-31", last: "GOT" };
const partly: StudyCard = { ...base, interval_days: 3, due: "2026-03-11", last: "PARTLY", mistake: { day: "2026-03-10", right: [] } };
const recovering: StudyCard = { ...base, interval_days: 6, due: "2026-03-11", mistake: { day: "2026-03-08", right: ["2026-03-10"] } };

/** Reads the card and checks that reading it changed nothing. */
const read = (card: StudyCard) => {
  const saved = structuredClone(card);
  const memory = memoryOf(card);
  expect(card).toStrictEqual(saved);
  return memory;
};

describe("legacy cards without an open mistake keep due minus interval_days", () => {
  // The shortened cases are a known limit: their real review date (2026-03-01) was not saved.
  it.each<[string, StudyCard, string]>([
    ["normal", base, "2026-03-01"],
    ["marked, not shortened", { ...base, mark: "GREEN" }, "2026-03-01"],
    ["shortened by applyMark", applyMark(base, "RED", "2026-03-10"), "2026-02-08"],
    ["shortened by beforeTest", beforeTest(base, "2026-03-01", "2026-03-06"), "2026-02-03"],
  ])("%s", (_name, card, lastReviewed) => {
    expect(read(card)).toMatchObject({ lastReviewed, stability: 30 });
  });

  it("never reviewed stays unreviewed", () => {
    expect(read({ ...base, interval_days: 0, last: null })).toBeUndefined();
  });
});

describe("legacy cards with an open mistake use its latest date", () => {
  it.each<[string, StudyCard, string]>([
    ["no recovery day", partly, "2026-03-10"],
    ["one recovery day", recovering, "2026-03-10"],
    ["several recovery days", { ...recovering, mistake: { day: "2026-03-08", right: ["2026-03-09", "2026-03-10"] } }, "2026-03-10"],
    ["recovery days out of order", { ...recovering, mistake: { day: "2026-03-08", right: ["2026-03-10", "2026-03-09"] } }, "2026-03-10"],
    ["also marked", { ...recovering, mark: "RED", due: "2026-03-10" }, "2026-03-10"],
    ["no saved gap", { ...partly, interval_days: 0, due: "2026-03-14" }, "2026-03-10"],
  ])("%s", (_name, card, lastReviewed) => {
    expect(read(card)?.lastReviewed).toBe(lastReviewed);
  });
});

describe("saved data", () => {
  it("returns FSRS learning unchanged, whatever the mistake says", () => {
    const learning = { stability: 12.5, difficulty: 7.25, reps: 9, lapses: 4, lastReviewed: "2026-02-01", lastGrade: "GOT" as const };
    expect(read({ ...recovering, learning })).toStrictEqual(learning);
  });

  it("upgrades the earlier learning shape without rewriting it or its date", () => {
    const learning = { stabilityDays: 8, difficulty: 6, successfulReviews: 2, lapses: 1, lastReviewed: "2026-02-01", lastGrade: "GOT" };
    const card = { ...recovering, learning: learning as unknown as StudyCard["learning"] };
    expect(read(card)).toMatchObject({ stability: 8, lastReviewed: "2026-02-01" });
  });

  it("marks and test dates add no learning data and keep interval_days", () => {
    for (const card of [applyMark(base, "RED", "2026-03-10"), beforeTest(base, "2026-03-01", "2026-03-06")]) {
      expect(card.learning).toBeUndefined();
      expect(card.interval_days).toBe(30);
    }
  });

  it("a success before the due date writes no learning and moves nothing", () => {
    const next = reviewCard(base, "GOT", "2026-03-10");
    expect(next).toStrictEqual(base);
  });
});

describe("same-day retries on a migrated card", () => {
  it("does not count a failure the old code already recorded today", () => {
    const first = reviewCard(partly, "MISSED", "2026-03-10");
    expect(first.learning).toMatchObject({ reps: 1, lapses: 0, lastReviewed: "2026-03-10", lastGrade: "PARTLY" });
    expect(reviewCard(first, "MISSED", "2026-03-10").learning).toStrictEqual(first.learning);
  });

  it("does not let a retry before the due date paint over today's failure", () => {
    const next = reviewCard(partly, "GOT", "2026-03-10");
    expect(next.learning).toBeUndefined();
    expect(next.last).toBe("PARTLY");
  });

  it("gives no credit for a retry when a red mark made the card due today", () => {
    const next = reviewCard(applyMark(partly, "RED", "2026-03-10"), "GOT", "2026-03-10");
    expect(next.learning).toMatchObject({ reps: 1, lastReviewed: "2026-03-10", lastGrade: "PARTLY" });
    expect(next.last).toBe("PARTLY");
  });

  it("lets a failure override today's recovery success once", () => {
    const stated: StudyCard = {
      ...recovering,
      learning: { stability: 6, difficulty: 5, reps: 1, lapses: 0, lastReviewed: "2026-03-10", lastGrade: "GOT" },
    };
    const first = reviewCard(recovering, "MISSED", "2026-03-10");
    expect(first.learning).toStrictEqual(reviewCard(stated, "MISSED", "2026-03-10").learning);
    expect(first.learning).toMatchObject({ reps: 2, lapses: 1 });
    for (const grade of ["MISSED", "GOT"] as const) {
      expect(reviewCard(first, grade, "2026-03-10").learning).toStrictEqual(first.learning);
    }
  });
});
