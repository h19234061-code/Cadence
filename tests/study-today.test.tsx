// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StudyToday } from "@/components/dashboard/StudyToday";
import type { DeadlineRecord } from "@/lib/firestore";

vi.mock("@/lib/firebase", () => ({ db: null }));
vi.mock("@/lib/materials", () => ({ fetchMaterials: async () => [] }));
vi.mock("@/lib/cardStore", () => ({ fetchCards: async () => [
  { id: "1", course_id: "c", source_id: "n", question: "q", answer: "a", interval_days: 0, due: "2026-12-28", last: null },
], saveCard: vi.fn(), deleteCard: vi.fn() }));
vi.mock("@/features/vault/repository", () => ({ fetchClassFiles: async () => ({ ok: true, value: [
  { id: "n", title: "Naming compounds notes", text: "Alkanes end in ane.", contentHash: "a" },
  { id: "w", title: "Naming compounds worksheet", text: "Name CH4.", contentHash: "b" },
] }) }));
vi.mock("@/lib/testPlan", async (original) => ({
  ...(await original<typeof import("@/lib/testPlan")>()),
  fetchPlan: async () => ({ topics: [{ id: "t0", name: "Naming Compounds" }], placed: {}, carded: {}, done: {} }),
}));

beforeEach(() => {
  // Node 25 has its own localStorage that hides jsdom's.
  const stored = new Map([["cadence_daily_minutes", "20"]]);
  vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: vi.fn(), removeItem: vi.fn() });
});
afterEach(cleanup);

const test = { id: "e", course_id: "c", title: "Chemistry Midterm", type: "EXAM", due_date: "2027-01-21" } as DeadlineRecord;

it("says what to study, how, and for how long within your limit", async () => {
  render(<StudyToday uid="u" today="2026-12-28" deadlines={[test]} lastSynced={null} />);
  expect(await screen.findByText("Naming Compounds")).toBeTruthy();
  expect(screen.getByText("5 parts, about 20 minutes")).toBeTruthy();
  expect(screen.getByText("Part 1 of 1: Naming compounds notes")).toBeTruthy();
  expect(screen.getByText("1 card")).toBeTruthy();
  expect(screen.getByText("Worksheets: Naming compounds worksheet")).toBeTruthy();
  expect(screen.getByText("Start session").getAttribute("href")).toBe("/study?start=1");
});

it("says so when no test is coming", () => {
  render(<StudyToday uid="u" today="2026-12-28" deadlines={[]} lastSynced={null} />);
  expect(screen.getByText(/No test with a date/)).toBeTruthy();
});
