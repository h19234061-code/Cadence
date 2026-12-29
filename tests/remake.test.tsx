// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TestPlan from "@/app/study/TestPlan";
import { swapCards } from "@/lib/cardStore";
import type { StudyCard } from "@/lib/cards";
import { isUnchecked, planSwap, sameQuestion } from "@/lib/remake";

const card = (id: string, question: string, extra: Partial<StudyCard> = {}): StudyCard => ({
  id, course_id: "c", source_id: "f", question, answer: "Methane", interval_days: 5, due: "2027-01-09", last: "GOT", ...extra,
});
const made = (question: string, answer = "Methane") => ({ question, answer, source: "methane is CH4" });

const saved = vi.hoisted(() => ({ cards: [] as unknown[], plan: {} as object }));
vi.mock("@/lib/firebase", () => ({ db: null }));
vi.mock("@/lib/materials", () => ({ fetchMaterials: async () => [] }));
vi.mock("@/lib/cardStore", () => ({
  addCards: vi.fn(async () => []),
  saveCard: vi.fn(async () => {}),
  fetchCards: async () => saved.cards,
  swapCards: vi.fn(async () => []),
}));
vi.mock("@/features/vault/repository", () => ({
  saveVaultItems: vi.fn(),
  fetchClassFiles: async () => ({ ok: true, value: [{ id: "f", title: "Alkanes", text: "Remember methane is CH4 here.", contentHash: "h" }] }),
}));
vi.mock("@/lib/testPlan", async (original) => ({
  ...(await original<typeof import("@/lib/testPlan")>()),
  fetchPlan: async () => ({ topics: [{ id: "t0", name: "Naming" }], placed: { f: "t0" }, carded: { f: "h" }, done: {}, ...saved.plan }),
  savePlanChange: async (_uid: string, _test: string, change: object) => void Object.assign(saved.plan, change),
  saveCarded: vi.fn(async () => {}),
}));

beforeEach(() => {
  // Node 25 has its own localStorage that hides jsdom's.
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(swapCards).mockClear();
});

describe("swapping cards", () => {
  it("keeps progress and the mistake mark on a matching question", () => {
    const swap = planSwap([card("1", "Name CH4?", { mistake: { day: "2027-01-01", right: [] } })], [made("name CH4")])!;
    expect(swap.updated[0]).toMatchObject({ id: "1", due: "2027-01-09", interval_days: 5, source: "methane is CH4", mistake: { day: "2027-01-01" } });
    expect(swap.fresh).toEqual([]);
    expect(swap.removed).toEqual([]);
  });

  it("keeps a missed card that has no match, and removes the other unmatched ones", () => {
    const swap = planSwap([card("1", "Old one", { mistake: { day: "2027-01-01", right: [] } }), card("2", "Old two")], [made("New", "Ethane")])!;
    expect(swap.updated).toEqual([expect.objectContaining({ id: "1", keep: true })]);
    expect(swap.removed).toEqual(["2"]);
  });

  it("keeps the old cards when too few new ones passed", () => {
    expect(planSwap([card("1", "a"), card("2", "b"), card("3", "c")], [made("d")])).toBeNull();
    expect(planSwap([card("1", "a")], [])).toBeNull();
  });

  it("does not mix up look-alike questions", () => {
    expect(sameQuestion(made("Solve 2x+3=7", "2"), made("Solve 2x-3=7", "5"))).toBe(false);
    expect(sameQuestion(made("What is the name of the compound CH4", "Methane"), made("What is the name of the compound C2H6", "Ethane"))).toBe(false);
  });

  it("never touches edited, hand-made or checked cards", () => {
    expect([card("1", "a", { keep: true }), card("2", "b", { source_id: undefined }), card("3", "c", { source: "x" })].some(isUnchecked)).toBe(false);
  });
});

it("has the AI check every file once, for its topic and whether it is a worksheet", async () => {
  saved.cards = [];
  saved.plan = { topics: [{ id: "t0", name: "Petroleum" }], placed: {}, carded: { f: "h" } };
  const ask = vi.fn(async () => new Response(JSON.stringify({ matches: [{ id: "f", topic: 0, worksheet: true }] })));
  vi.stubGlobal("fetch", ask);
  const screenFor = () => (
    <TestPlan uid="u" testId="e" testDay="2027-01-21" courseId="c" today="2026-12-29" geminiKey="k" cards={[]}
      onAdded={() => {}} onChanged={() => {}} onDeleted={() => {}} />
  );
  render(screenFor());
  await waitFor(() => expect(saved.plan).toMatchObject({ ai: { f: { topic: "t0", sheet: true, v: "h:t0" } } }));
  cleanup();
  render(screenFor());
  await screen.findByText("Worksheets: practice questions and tests");
  await new Promise((done) => setTimeout(done, 50));
  expect(ask).toHaveBeenCalledTimes(1);
  saved.plan = {};
});

it("remakes unchecked cards from the button and counts the rejected ones", async () => {
  const old = card("1", "Name CH4");
  saved.cards = [old];
  // The file was already checked, so nothing is sent until you tap.
  saved.plan = { ai: { f: { topic: "t0", sheet: false, v: "h:t0" } } };
  const sent = [made("Name CH4"), { question: "Invented", answer: "x", source: "not in the file at all" }];
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ cards: sent }))));
  render(
    <TestPlan uid="u" testId="e" testDay="2027-01-21" courseId="c" today="2026-12-28" geminiKey="k" cards={[old]}
      onAdded={() => {}} onChanged={() => {}} onDeleted={() => {}} />
  );
  const button = await screen.findByText("Remake all unchecked cards");
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(await screen.findByText(/rejected by the source check: 1\./)).toBeTruthy();
  expect(vi.mocked(swapCards).mock.calls[0][2]).toMatchObject({ updated: [{ id: "1", due: "2027-01-09" }], fresh: [], removed: [] });
});
