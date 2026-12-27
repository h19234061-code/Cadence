import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase", () => ({ db: null }));
import { sortFiles, topicsForTest, upcomingTests } from "@/lib/testPlan";
import type { DeadlineRecord } from "@/lib/firestore";
import type { MaterialRecord } from "@/lib/materials";

describe("test plan", () => {
  it("lists tests still to come, nearest first", () => {
    const d = (id: string, type: string, due_date: string) => ({ id, type, due_date }) as DeadlineRecord;
    const list = upcomingTests([d("b", "EXAM", "2027-01-21"), d("old", "EXAM", "2026-01-01"), d("hw", "ASSIGNMENT", "2027-01-02"), d("a", "QUIZ", "2027-01-05")], "2026-12-27");
    expect(list.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("takes topics only from this test's guide, and keeps files where you put them", () => {
    const m = (name: string, id: string, text: string) => ({ name, deadline_ids: [id], text }) as MaterialRecord;
    const topics = topicsForTest([m("Auto: Study guide - Midterm", "a", "Topic 2: Naming Compounds\nTopic 4: Food"), m("Auto: Study guide - Old", "z", "Topic 9: Waves")], "a");
    expect(topics.map((t) => t.name)).toEqual(["Topic 2: Naming Compounds", "Topic 4: Food"]);
    const files = [{ id: "f", title: "Food.pptx", text: "" }, { id: "g", title: "Lab", text: "" }];
    const where = sortFiles(files, { topics, placed: { g: "t0" }, carded: {} });
    expect([where.get("f"), where.get("g")]).toEqual(["t1", "t0"]);
  });
});
