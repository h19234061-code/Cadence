import { describe, expect, it } from "vitest";
import { nextSession } from "@/lib/session";

const topics = [{ id: "a", mark: null }, { id: "b", mark: "RED" as const }, { id: "c", mark: null }];

describe("daily session", () => {
  it("starts topics not studied yet, and moves on after a missed day without doubling", () => {
    expect(nextSession(topics, {}, "2026-12-27", "2027-01-21")?.topicId).toBe("b");
    expect(nextSession(topics, { b: "2026-12-27" }, "2026-12-30", "2027-01-21")?.topicId).toBe("a");
  });

  it("goes to weak topics with mixed practice in the last days, within your limit", () => {
    const session = nextSession(topics, { a: "2027-01-01", b: "2027-01-02", c: "2027-01-03" }, "2027-01-19", "2027-01-21", 20);
    expect(session?.topicId).toBe("b");
    expect(session?.steps.map((s) => s.step)).toEqual(["recall", "mixed", "rate"]);
    expect(session?.steps.reduce((sum, s) => sum + s.minutes, 0)).toBeLessThanOrEqual(21);
  });
});
