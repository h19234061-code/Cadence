import { hasSource } from "@/lib/makeCards";
import { describe, expect, it } from "vitest";
import { cleanCards, dueCards, reviewCard, reviewReason, type StudyCard } from "@/lib/cards";

const card: StudyCard = { id: "a", course_id: "c", question: "q", answer: "a", interval_days: 0, due: "2026-12-28", last: null };

describe("study cards", () => {
  it("spaces out known cards and brings back missed ones", () => {
    const got = reviewCard(card, "GOT", "2026-12-31");
    // FSRS-6 defaults: 3 days after a first success, then 14.
    expect(got.due).toBe("2027-01-03");
    expect(reviewCard(got, "GOT", "2027-01-03").interval_days).toBe(14);
    expect(reviewCard(got, "MISSED", "2027-01-03").due).toBe("2027-01-04");
  });

  it("asks weak cards first and leaves out ones not due", () => {
    const list = [
      card,
      { ...card, id: "later", due: "2027-02-01" },
      { ...card, id: "weak", last: "MISSED" as const },
    ];
    expect(dueCards(list, "2026-12-28").map((c) => c.id)).toEqual(["weak", "a"]);
  });

  it("drops incomplete and repeated cards", () => {
    const raw = [{ question: "New", answer: "x" }, { question: "new", answer: "y" }, { question: "Q", answer: "z" }, { question: "no answer" }];
    expect(cleanCards(raw, ["q"])).toEqual([{ question: "New", answer: "x" }]);
  });
});

describe("studying ahead", () => {
  const card: StudyCard = { id: "1", course_id: "c", question: "q", answer: "a", interval_days: 0, due: "2027-01-01", last: null };

  it("doesn't push a card away when you repeat it the same day", () => {
    const once = reviewCard(card, "GOT", "2027-01-01");
    expect(reviewCard(once, "GOT", "2027-01-01")).toEqual(once);
  });

  it("keeps a missed card due tomorrow after a successful retry", () => {
    const missed = reviewCard(card, "MISSED", "2027-01-01");
    expect(reviewCard(missed, "GOT", "2027-01-01")).toMatchObject({ due: "2027-01-02", last: "MISSED" });
  });
});
  it("does not create review history when a never-reviewed card is answered early", () => {
  const futureCard: StudyCard = {
    ...card,
    due: "2027-01-05",
    interval_days: 0,
    last: null,
  };

  const early = reviewCard(futureCard, "GOT", "2027-01-01");

  expect(early).toEqual(futureCard);

  const actualReview = reviewCard(early, "GOT", "2027-01-05");
  expect(actualReview.learning?.lastReviewed).toBe("2027-01-05");
  expect(actualReview.learning?.lastGrade).toBe("GOT");
});

describe("checked cards", () => {
  it("accepts only a source line that is in the file", () => {
    const text = "Alkanes:\n• Ethane is C2H6, a saturated hydrocarbon.";
    expect(hasSource("Ethane is C2H6, a saturated hydrocarbon", text)).toBe(true);
    expect(hasSource("Ethane is C2H4, an unsaturated hydrocarbon", text)).toBe(false);
    expect(hasSource(undefined, text)).toBe(false);
    expect(hasSource("Ethane is C2H6", "Ethane is C₂H₆.")).toBe(true);
  });

  it("keeps the next review before the test", () => {
    const card: StudyCard = { id: "1", course_id: "c", question: "q", answer: "a", interval_days: 14, due: "2027-01-10", last: "GOT" };
    expect(reviewCard(card, "GOT", "2027-01-10", "2027-01-21").due).toBe("2027-01-20");
  });
});


describe("adaptive review history", () => {
  it("grows intervals after successful recall and records difficulty", () => {
    const first = reviewCard(card, "GOT", "2026-12-31");
    expect(first.learning).toMatchObject({ reps: 1, lapses: 0, lastGrade: "GOT", lastReviewed: "2026-12-31" });
    expect(first.interval_days).toBe(3);

    const second = reviewCard(first, "GOT", "2027-01-03");
    expect(second.interval_days).toBe(14);
    expect(second.learning?.reps).toBe(2);
    expect(second.learning!.stability).toBeGreaterThan(first.learning!.stability);
    expect(second.learning!.difficulty).toBeLessThanOrEqual(first.learning!.difficulty);
  });

  it("makes repeated failures harder and brings them back tomorrow", () => {
    const first = reviewCard(card, "MISSED", "2026-12-31");
    const second = reviewCard(first, "MISSED", "2027-01-01");
    expect(first.due).toBe("2027-01-01");
    expect(second.due).toBe("2027-01-02");
    // A first-ever failure is not a lapse in FSRS: nothing had been learned yet.
    expect(second.learning?.lapses).toBe(1);
    expect(second.learning?.difficulty).toBeGreaterThan(first.learning!.difficulty);
    expect(second.learning!.stability).toBeLessThanOrEqual(first.learning!.stability);
  });

  it("does not reward same-day repetition with a longer interval", () => {
    const first = reviewCard(card, "GOT", "2026-12-31");
    const repeated = reviewCard(first, "GOT", "2026-12-31");
    expect(repeated.interval_days).toBe(first.interval_days);
    expect(repeated.due).toBe(first.due);
  });
});


describe("review explanations", () => {
  it("explains weak and missed cards before the learner answers", () => {
    expect(reviewReason({ ...card, mark: "RED" }, "2026-12-31")).toContain("Red topic");
    expect(reviewReason({ ...card, last: "MISSED" }, "2026-12-31")).toContain("you missed it last time");
    expect(reviewReason({ ...card, last: "PARTLY" }, "2026-12-31")).toContain("partly last time");
  });
});
