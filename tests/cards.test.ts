import { hasSource } from "@/lib/makeCards";
import { describe, expect, it } from "vitest";
import { cleanCards, dueCards, reviewCard, type StudyCard } from "@/lib/cards";

const card: StudyCard = { id: "a", course_id: "c", question: "q", answer: "a", interval_days: 0, due: "2026-12-28", last: null };

describe("study cards", () => {
  it("spaces out known cards and brings back missed ones", () => {
    const got = reviewCard(card, "GOT", "2026-12-31");
    expect(got.due).toBe("2027-01-02");
    expect(reviewCard(got, "GOT", "2027-01-02").interval_days).toBe(5);
    expect(reviewCard(got, "MISSED", "2027-01-02").due).toBe("2027-01-03");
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
