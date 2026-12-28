// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Session from "@/app/study/Session";
import { nextSession } from "@/lib/session";
import { GUIDES, kindFor, type Kind } from "@/lib/subjects";

vi.mock("@/lib/firebase", () => ({ db: null }));
vi.mock("@/lib/cardStore", () => ({ saveCard: vi.fn(), deleteCard: vi.fn() }));

beforeEach(() => {
  // Node 25 has its own localStorage that hides jsdom's.
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
});
afterEach(cleanup);

describe("study style per subject", () => {
  it("picks it from the class name", () => {
    const names: Array<[string, Kind]> = [
      ["Math - Grade 11", "math"], ["Mathématiques", "math"], ["Chemistry", "science"], ["Physique", "science"],
      ["SVT", "biology"], ["Social Science", "humanities"], ["Computer Science", "computing"], ["Histoire", "humanities"],
      ["English Literature", "essay"], ["Français", "language"], ["عربي", "language"], ["Physical Education", "general"], ["Advisory", "general"],
    ];
    for (const [name, kind] of names) expect([name, kindFor(name)]).toEqual([name, kind]);
  });

  it("gives every subject 40 minutes", () => {
    for (const g of Object.values(GUIDES)) expect(g.steps.reduce((sum, s) => sum + s[1], 0)).toBe(40);
  });

  const topics = [{ id: "a", mark: null }, { id: "b", mark: null }];

  it("warms up on earlier topics and ends math with timed problems", () => {
    const second = nextSession(topics, { a: "2027-01-01" }, "2027-01-02", "2027-01-21", 0, "math")!;
    expect(second.steps[0].step).toBe("review");
    expect(second.steps.reduce((sum, s) => sum + s.minutes, 0)).toBe(40);
    const last = nextSession(topics, {}, "2027-01-19", "2027-01-21", 0, "math")!;
    expect(last.steps.map((s) => s.step)).toEqual(["mixed", "practice", "rate"]);
  });

  it("tells a math student to solve, even without a worksheet", () => {
    const session = { topicId: "a", final: false, kind: "math" as const, steps: [{ step: "practice" as const, minutes: 20 }] };
    render(
      <Session storageKey="k" uid="u" today="2027-01-01" session={session} topic="Quadratics" files={[]} topicCards={[]} testCards={[]}
        onChanged={() => {}} onDeleted={() => {}} onRate={() => {}} onClose={() => {}} />
    );
    expect(screen.getByText(/Solve on paper without looking/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Your work"), { target: { value: "x = 2" } });
    fireEvent.click(screen.getByText("Check against my notes"));
    expect(screen.getByText(/No notes found/)).toBeTruthy();
  });
});
