import { describe, expect, it } from "vitest";
import { parseChat } from "@/lib/apiRequests";

describe("parseChat tutor mode access", () => {
  it("downgrades post-Level-5 modes below Level 5", () => {
    for (const activeMode of ["TIMED_PRACTICE_TEST", "FEYNMAN_TEACH_BACK", "SPEED_SPRINT"]) {
      const parsed = parseChat({
        userMessage: "Start a session",
        activeMode,
        currentLevel: 4,
      });
      expect(parsed.activeMode).toBe("MASTERY_LADDER");
    }
  });

  it("keeps post-Level-5 modes available at Level 5 and above", () => {
    for (const currentLevel of [5, 6]) {
      const parsed = parseChat({
        userMessage: "Start a session",
        activeMode: "TIMED_PRACTICE_TEST",
        currentLevel,
      });
      expect(parsed.activeMode).toBe("TIMED_PRACTICE_TEST");
    }
  });

  it("keeps the always-unlocked modes available below Level 5", () => {
    for (const activeMode of ["MASTERY_LADDER", "COLD_REVIEW", "WEAKNESS_RECOVERY"]) {
      const parsed = parseChat({
        userMessage: "Start a session",
        activeMode,
        currentLevel: 1,
      });
      expect(parsed.activeMode).toBe(activeMode);
    }
  });
});
