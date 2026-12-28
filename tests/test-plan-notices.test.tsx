// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TestPlan from "@/app/study/TestPlan";

vi.mock("@/lib/firebase", () => ({ db: null }));
vi.mock("@/lib/materials", () => ({
  fetchMaterials: async () => [{ name: "Study guide", deadline_ids: ["e"], text: "Topic 2: Naming Compounds\nTopic 3: Petroleum" }],
}));
vi.mock("@/lib/cardStore", () => ({ addCards: vi.fn(), saveCard: vi.fn(async () => {}), deleteCard: vi.fn() }));
vi.mock("@/features/vault/repository", () => ({
  saveVaultItems: vi.fn(),
  fetchClassFiles: async () => ({ ok: true, value: [{ id: "f", title: "Alkanes", text: "naming compounds", contentHash: "new" }] }),
}));
vi.mock("@/lib/testPlan", async (original) => ({
  ...(await original<typeof import("@/lib/testPlan")>()),
  fetchPlan: async () => ({ topics: [{ id: "t0", name: "Topic 2: Naming Compounds" }], placed: { f: "t0" }, carded: { f: "old" }, done: {} }),
}));

beforeEach(() => {
  // Node 25 has its own localStorage that hides jsdom's.
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
});
afterEach(cleanup);

it("says when the guide gained a topic and when a carded file changed", async () => {
  const card = { id: "1", course_id: "c", source_id: "f", question: "q", answer: "a", interval_days: 0, due: "2027-01-01", last: null };
  render(
    <TestPlan uid="u" testId="e" testDay="2027-01-21" courseId="c" today="2026-12-28" geminiKey="" cards={[card]}
      onAdded={() => {}} onChanged={() => {}} onDeleted={() => {}} />
  );
  expect(await screen.findByText(/topics that aren’t here: Topic 3/)).toBeTruthy();
  expect(screen.getByText(/Changed since their cards were made: Alkanes/)).toBeTruthy();
});
