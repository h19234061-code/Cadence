import { describe, expect, it } from "vitest";
import { generateDeadlineTasks, rolloverMissedTasks, STUDY_PROFILES } from "@/lib/scheduler";

const exam = { id: "d", course_id: "c", title: "Midterm", type: "EXAM" as const, due_date: "2026-12-20" };

describe("planner limits", () => {
  it("does not move prep past an exam that already happened", () => {
    const profile = STUDY_PROFILES.college;
    const { tasks } = generateDeadlineTasks(exam, { today: "2026-12-10", profile });
    const rolled = rolloverMissedTasks(tasks, { today: "2026-12-25", deadlines: [exam], profile });
    expect(rolled.tasks.filter((t) => t.status === "PENDING" && !t.is_finals_recall)).toHaveLength(0);
  });
});
