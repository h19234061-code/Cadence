import { expect, it } from "vitest";
import { applyGrade, parseTutorResponse } from "@/lib/gems";
import { buildMissedReview } from "@/lib/missedReview";
import { isReviewDue, nextDrillStreak } from "@/features/vault/spacing";
import { fitToLimit } from "@/lib/dailyLimit";
import { buildQueue } from "@/features/vault/priority";

it("keeps brackets inside a mistake log and ignores the model's claimed level", () => {
  const r = parseTutorResponse('[Level 5 | Streak: 0/4]\n[WEAKNESS_LOG: concept="sets" | mistake="used [0,1]" | hook="open"]', 1, 0);
  expect(r.level).toBe(1);
  expect(r.weaknessLogs[0].memory_hook).toBe("open");
  expect(r.cleanText).not.toContain("hook");
});

it("puts tomorrow's quiz ahead of a distant final", () => {
  const item = (id: string, kind: "quiz" | "final", dueAt: string) =>
    ({ id, kind, dueAt, unassistedCheckRequired: false, decayState: "fresh" as const, confidenceScore: 0, minutes: 10 });
  const { queue } = buildQueue(
    [item("final", "final", "2027-04-10T23:59"), item("quiz", "quiz", "2027-01-11T23:59")],
    10,
    new Date("2027-01-10T18:00")
  );
  expect(queue[0].id).toBe("quiz");
});

it("applies the streak and level rules from the grade", () => {
  expect(applyGrade(1, 2, "correct")).toEqual({ level: 2, streak: 0 });
  expect(applyGrade(4, 2, "correct")).toEqual({ level: 4, streak: 3 });
  expect(applyGrade(5, 3, "correct")).toEqual({ level: 6, streak: 0 });
  expect(applyGrade(3, 2, "slip")).toEqual({ level: 3, streak: 2 });
  expect(applyGrade(3, 2, "wrong")).toEqual({ level: 3, streak: 0 });
});

it("shows the app's header and changes nothing without a grade", () => {
  const graded = parseTutorResponse("[Level 4 | Streak: 0/4] Right.\n[GRADE: correct]", 1, 1);
  expect(graded.cleanText).toBe("[Level 1 | Streak: 2/3]\nRight.");
  expect(parseTutorResponse("Great!", 2, 2)).toMatchObject({ level: 2, streak: 2 });
});

it("brings a missed topic back tomorrow, once", () => {
  const review = buildMissedReview("c1", "Limits at infinity", "2027-01-10");
  expect(review).toMatchObject({ scheduled_date: "2027-01-11", task_type: "COLD_REVIEW", is_manual_override: true });
  expect(buildMissedReview("c1", "limits at infinity", "2027-01-10").id).toBe(review.id);
});

it("moves a missed topic above one that is slightly nearer", () => {
  const item = (id: string, dueAt: string, missed: boolean) =>
    ({ id, kind: "test" as const, dueAt, unassistedCheckRequired: missed, decayState: "fresh" as const, confidenceScore: 0.5, minutes: 10 });
  const { queue } = buildQueue(
    [item("nearer", "2027-01-14T23:59", false), item("missed", "2027-01-16T23:59", true)],
    60,
    new Date("2027-01-10T18:00")
  );
  expect(queue[0].id).toBe("missed");
});

it("spaces reviews further apart after each pass on a new day", () => {
  const drilled = (drillStreak: number) => ({ drillStreak, lastDrilledAt: "2027-01-10T12:00:00Z" });
  expect(isReviewDue(drilled(1), new Date("2027-01-12T12:00:00Z"))).toBe(true);
  expect(isReviewDue(drilled(2), new Date("2027-01-12T12:00:00Z"))).toBe(false);
  expect(isReviewDue(drilled(3), new Date("2027-01-31T12:00:00Z"))).toBe(true);
  expect(nextDrillStreak(drilled(1), true, new Date("2027-01-10T12:30:00Z"))).toBe(1);
  expect(nextDrillStreak(drilled(1), true, new Date("2027-01-13T12:00:00Z"))).toBe(2);
  expect(nextDrillStreak(drilled(3), false)).toBe(0);
});

it("fits the most urgent work into the minutes available", () => {
  const task = (id: string, priority: number, duration_mins: number, scheduled_date = "2027-01-10") => ({
    ...buildMissedReview("c1", id, "2027-01-09"), id, priority, duration_mins, scheduled_date,
  });
  const plan = fitToLimit(
    [task("later", 3, 30), task("long", 2, 90), task("urgent", 1, 45), task("tomorrow", 1, 5, "2027-01-11")],
    80,
    "2027-01-10"
  );
  expect(plan.fits.map((t) => t.id)).toEqual(["urgent", "later"]);
  expect(plan.over.map((t) => t.id)).toEqual(["long"]);
  expect(plan.used).toBe(75);
});
