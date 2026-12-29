// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReadyCheck from "@/app/study/ReadyCheck";
import { reviewCard, type StudyCard } from "@/lib/cards";
import { cardsToCheck, extraTask, mockDates, notReady, toRepair } from "@/lib/ready";
import { hasSource } from "@/lib/makeCards";

const remove = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/cardStore", () => ({ deleteCard: remove }));

const card = (id: string): StudyCard => ({ id, course_id: "c", question: `Q ${id}`, answer: "A", interval_days: 0, due: "2027-01-01", last: null });
const topic = { id: "t", name: "Naming" };
const many = Array.from({ length: 14 }, (_, i) => card(String(i)));

afterEach(cleanup);

describe("ready rules", () => {
  it("asks for 10 cards, or all of them after two wrong ones", () => {
    expect(cardsToCheck("t", many, {}).left).toBe(10);
    expect(cardsToCheck("t", many, { wrong: { t: 2 } }).left).toBe(14);
  });

  it("is ready only with cards checked, worksheets marked, diagrams done and 85% in the latest mock", () => {
    const state = { right: { a: true }, sheets: { w: { score: 9, outOf: 10, day: "2027-01-02" } }, drawn: { t: "2027-01-02" } };
    const mock = (score: number) => ({ day: "2027-01-10", score, total: 20, byTopic: [{ name: "Naming", score, total: 20 }] });
    expect(notReady(topic, [card("a")], ["w"], [mock(17)], state)).toEqual([]);
    expect(notReady(topic, [card("a")], ["w"], [mock(18), mock(10)], state)).toEqual(["mock 50%, needs 85%"]);
    expect(notReady(topic, [], ["w"], [], {})).toEqual(["no cards yet", "1 worksheets to solve", "diagrams not done", "no mock score yet"]);
  });

  it("plans the mocks before the test and counts misses", () => {
    expect(mockDates("2027-01-21", []).map((m) => m.day)).toEqual(["2027-01-10", "2027-01-17"]);
    const twice = reviewCard(reviewCard(card("a"), "MISSED", "2027-01-01"), "MISSED", "2027-01-02");
    expect(twice.misses).toBe(2);
  });
});

it("gives one extra job at a time: a due mock, then cards, worksheets and diagrams", () => {
  const topics = [{ ...topic, cards: [card("a")], sheets: [{ id: "w", title: "Sheet 1" }] }];
  const next = (today: string, state = {}, mocks: Parameters<typeof extraTask>[1] = []) =>
    extraTask(topics, mocks, state, today, "2027-01-21");
  expect(next("2027-01-02")).toMatchObject({ title: "Check 1 Naming cards", more: 2 });
  expect(next("2027-01-02", { right: { a: true } })?.title).toBe("Solve on paper: Sheet 1");
  expect(next("2027-01-10")?.title).toBe("Sit a timed mock exam");
  // The first mock was missed: after the second is done, nothing is owed.
  const late = [{ day: "2027-01-17", score: 1, total: 1, byTopic: [] }];
  expect(next("2027-01-18", {}, late)?.title).toBe("Check 1 Naming cards");
});

it("deletes a wrong card only on the second tap", async () => {
  const onSave = vi.fn();
  render(
    <ReadyCheck uid="u" today="2026-12-29" testDay="2027-01-21" mocks={[]} state={{}} onSave={onSave} onAsked={() => {}} onDeleted={() => {}}
      topics={[{ ...topic, cards: [card("a")], files: [] }]} />
  );
  fireEvent.click(screen.getByText("Wrong"));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Tap again to delete it"));
  await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith({ wrong: { t: 1 } }));
  expect(remove).toHaveBeenCalledWith("u", "a");
});

it("repairs what a weak mock showed, until you say it is redone", () => {
  const mocks = [{ day: "2027-01-10", score: 0, total: 1, byTopic: [{ name: "Naming", score: 0, total: 1 }], missed: ["a"] }];
  expect(toRepair(topic, [card("a"), card("b")], mocks, {}).map((c) => c.id)).toEqual(["a"]);
  expect(toRepair(topic, [card("a")], mocks, { repaired: { t: 1 } })).toEqual([]);
});

it("accepts short formula lines and split PDF words, but not invented lines", () => {
  expect(hasSource("Methane: CH4", "Methane : CH4")).toBe(true);
  expect(hasSource("Alkanes are saturated hydrocarbons", "Alk anes are satur ated hydrocarbons.")).toBe(true);
  expect(hasSource("Alkanes contain double bonds", "Alkanes are saturated hydrocarbons.")).toBe(false);
  expect(hasSource("is a", "this is a test")).toBe(false);
});

it("releases a held question once a mock has shown it", () => {
  expect(reviewCard({ ...card("a"), unseen: true }, "GOT", "2027-01-10").unseen).toBe(false);
});
