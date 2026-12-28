// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MockExam, { pickPaper } from "@/app/study/MockExam";
import { reviewCard, type StudyCard } from "@/lib/cards";
import { guidePoints, pointStatus } from "@/lib/coverage";
import { reminderFile } from "@/lib/reminder";
import { planColour } from "@/lib/testPlan";

vi.mock("@/lib/firebase", () => ({ db: null }));
vi.mock("@/lib/cardStore", () => ({ saveCard: vi.fn(async () => {}) }));

beforeEach(() => {
  // Node 25 has its own localStorage that hides jsdom's.
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
});
afterEach(cleanup);

const card: StudyCard = { id: "1", course_id: "c", question: "Name CH4", answer: "Methane", interval_days: 0, due: "2027-01-01", last: null };

it("keeps a mistake until it's right on two later days", () => {
  let c = reviewCard(card, "MISSED", "2027-01-01");
  c = reviewCard(c, "GOT", "2027-01-01");
  expect(c.mistake).toEqual({ day: "2027-01-01", right: [] });
  c = reviewCard(c, "GOT", "2027-01-02");
  expect(c).toMatchObject({ due: "2027-01-03", mistake: { right: ["2027-01-02"] } });
  c = reviewCard(c, "GOT", "2027-01-03");
  expect(c.mistake).toBeUndefined();
});

it("checks each guide line against files and answers", () => {
  const points = guidePoints("Topic 1: Alkanes\n- Name straight chain alkanes\n- Fractional distillation", [{ id: "t0", name: "Topic 1: Alkanes" }]);
  const [naming, distilling] = points.get("t0")!;
  const files = ["How to name straight chain alkanes."];
  expect(pointStatus(naming, files, [])).toBe("not practised");
  expect(pointStatus(distilling, files, [])).toBe("no material");
  expect(pointStatus(naming, files, [{ ...card, question: "Name these straight chain alkanes", last: "GOT" }])).toBe("solid");
});

it("moves a topic up after a weak school mark", () => {
  const topic = { id: "t0", name: "Alkanes" };
  const plan = { topics: [topic], placed: {}, carded: {}, marks: [{ day: "2027-01-01", name: "Quiz", score: 5, outOf: 10, topicId: "t0" }] };
  expect(planColour(plan, topic, [], "2027-01-02")).toBe("RED");
  expect(planColour(plan, { ...topic, rated: { mark: "GREEN" as const, day: "2027-01-05" } }, [], "2027-01-05")).toBe("GREEN");
});

it("repeats the reminder until the day before the test", () => {
  const file = reminderFile("17:30", "2026-12-28", "2027-01-21", "Chemistry, midterm");
  expect(file).toContain("DTSTART:20261228T173000");
  expect(file).toContain("RRULE:FREQ=DAILY;UNTIL=20270120T235959");
  expect(file).toContain("Chemistry\\, midterm");
});

it("builds a paper across topics and scores it after marking", () => {
  const topics = [
    { id: "a", name: "A", cards: [card, { ...card, id: "2" }] },
    { id: "b", name: "B", cards: [{ ...card, id: "3" }] },
  ];
  expect(pickPaper(topics, new Set(), 2).map((c) => (c.id === "3" ? "b" : "a"))).toEqual(["a", "b"]);
  const onResult = vi.fn();
  render(
    <MockExam uid="u" storageKey="k" today="2027-01-01" testDay="2027-01-21" topics={topics} sheetIds={new Set()} history={[]} onResult={onResult} onChanged={() => {}} />
  );
  fireEvent.click(screen.getByText("Start mock exam"));
  fireEvent.click(screen.getByText("Finish and mark"));
  screen.getAllByText("Got it").forEach((b, i) => fireEvent.click(i === 0 ? screen.getAllByText("Missed")[0] : b));
  fireEvent.click(screen.getByText("Save score"));
  expect(onResult.mock.calls[0][0]).toMatchObject({ score: 2, total: 3 });
});
