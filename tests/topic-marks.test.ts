import { describe, expect, it } from "vitest";
import { applyMark, dueCards, markFromCards, reviewCard, topicColour, type CardGrade, type StudyCard } from "@/lib/cards";

const card = (id: string, extra: Partial<StudyCard> = {}): StudyCard => ({
  id, question: id, answer: "a", course_id: "c", interval_days: 8, due: "2027-01-20", last: null, ...extra,
});

describe("topic colours", () => {
  it("comes from your answers once there are three", () => {
    const answered = (...grades: CardGrade[]) => grades.map((last, i) => card(String(i), { last }));
    expect(markFromCards(answered("GOT", "GOT"))).toBeNull();
    expect(markFromCards(answered("GOT", "GOT", "GOT"))).toBe("GREEN");
    const unanswered = [1, 2, 3, 4].map((i) => card(`n${i}`));
    expect(markFromCards([...answered("GOT", "GOT", "GOT"), ...unanswered])).toBe("YELLOW");
    expect(markFromCards(answered("GOT", "PARTLY", "MISSED"))).toBe("YELLOW");
    expect(markFromCards(answered("MISSED", "MISSED", "GOT"))).toBe("RED");
  });

  it("brings weak topics back sooner and puts them first", () => {
    const red = applyMark(card("red"), "RED", "2027-01-01");
    expect(red.due).toBe("2027-01-01");
    expect(applyMark(card("y"), "YELLOW", "2027-01-01").due).toBe("2027-01-04");
    expect(reviewCard(red, "GOT", "2027-01-01").due).toBe("2027-01-02");
    const list = dueCards([card("plain", { due: "2027-01-01" }), red], "2027-01-01");
    expect(list.map((c) => c.id)).toEqual(["red", "plain"]);
  });
});

describe("session rating", () => {
  const answered = (last: CardGrade) => [1, 2, 3].map((i) => card(String(i), { last }));
  const rated = (mark: "RED" | "GREEN") => ({ rated: { mark, day: "2027-01-01" } });

  it("can't look better than recent answers, and gives way to them later", () => {
    expect(topicColour(rated("GREEN"), answered("MISSED"), "2027-01-02")).toBe("RED");
    expect(topicColour(rated("RED"), answered("GOT"), "2027-01-02")).toBe("RED");
    expect(topicColour(rated("RED"), answered("GOT"), "2027-01-10")).toBe("GREEN");
    expect(topicColour({ mark: "YELLOW" }, answered("GOT"), "2027-01-10")).toBe("YELLOW");
  });
});
