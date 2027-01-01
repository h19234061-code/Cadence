// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import Session from "@/app/study/Session";
import type { VaultFile } from "@/features/vault/types";
import type { StudyCard } from "@/lib/cards";
import type { Step } from "@/lib/session";

vi.mock("@/lib/cardStore", () => ({ saveCard: vi.fn(() => new Promise(() => {})), deleteCard: vi.fn(async () => {}) }));
// Node 25 has its own localStorage that hides jsdom's, so each test gets a plain one.
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sheet = { id: "w", title: "Naming solved worksheet", text: "SECRET SOLUTION", materialRole: "worksheets" } as VaultFile;
const card: StudyCard = { id: "c", course_id: "x", source_id: "w", question: "Name NaCl", answer: "Sodium chloride", interval_days: 0, due: "2026-12-28", last: null };

function open(step: Step, cards: StudyCard[]) {
  render(
    <Session storageKey="k" uid="u" today="2026-12-28" session={{ topicId: "t", final: false, steps: [{ step, minutes: 8 }] }}
      topic="Naming" files={[sheet]} topicCards={cards} testCards={cards} onChanged={() => {}} onDeleted={() => {}} onRate={() => {}} onClose={() => {}} />
  );
}
const type = () => fireEvent.change(screen.getByRole("textbox"), { target: { value: "my try" } });

describe("worksheet answers", () => {
  it("are left out of the reading step", () => {
    open("lesson", [card]);
    expect(screen.queryByText(/SECRET/)).toBeNull();
  });

  it("show the question first, and the answer only after you try", () => {
    open("practice", [card]);
    expect(screen.getByText("Name NaCl")).toBeTruthy();
    expect(screen.queryByText(/Sodium|SECRET/)).toBeNull();
    type();
    fireEvent.click(screen.getByRole("button", { name: "Show key points" }));
    expect(screen.getByText("Sodium chloride")).toBeTruthy();
  });

  it("stay hidden without cards until something is typed", () => {
    open("practice", []);
    expect(screen.queryByText(/SECRET/)).toBeNull();
    type();
    fireEvent.click(screen.getByRole("button", { name: /show worksheets/i }));
    expect(screen.getByText("SECRET SOLUTION")).toBeTruthy();
  });
});

describe("cards in a session", () => {
  it("move on without waiting for the server", () => {
    open("practice", [card, { ...card, id: "d", question: "Name KBr" }]);
    type();
    fireEvent.click(screen.getByRole("button", { name: "Show key points" }));
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(screen.getByText("Name KBr")).toBeTruthy();
  });

  it.each(["Partly", "Missed"])("bring a card marked %s back after the others", (label) => {
    open("practice", [card, { ...card, id: "d", question: "Name KBr" }]);
    for (const [question, button] of [["Name NaCl", label], ["Name KBr", "Got it"]]) {
      expect(screen.getByText(question)).toBeTruthy();
      type();
      fireEvent.click(screen.getByRole("button", { name: "Show key points" }));
      fireEvent.click(screen.getByRole("button", { name: button }));
    }
    expect(screen.getByText("Name NaCl")).toBeTruthy();
  });

  it("show their source, and delete only on the second tap", () => {
    open("practice", [card]);
    expect(screen.getByText("From: Naming solved worksheet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete card" }));
    expect(screen.getByText("Name NaCl")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tap again to delete" }));
    expect(screen.queryByText("Name NaCl")).toBeNull();
  });
});
