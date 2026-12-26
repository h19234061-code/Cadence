import { describe, expect, it } from "vitest";
import {
  addToSchedule,
  buildScheduleForDeadlines as build,
  rescheduleDeadline,
  rolloverMissedTasks,
  STUDY_PROFILES as P,
  type DeadlineInput,
  type StudyTask,
} from "@/lib/scheduler";

const TODAY = "2026-12-26";
const exam = (id: string, due: string): DeadlineInput => ({
  id, course_id: `c_${id}`, title: id, type: "EXAM", due_date: due,
});
const trio = [exam("a", "2027-01-08"), exam("b", "2027-01-09"), exam("c", "2027-01-11")];
const college = () => build(trio, { today: TODAY, profile: P.college }).tasks;
const ids = (tasks: StudyTask[]) => new Set(tasks.map((t) => t.id));
const planned = (tasks: StudyTask[], id: string) =>
  tasks.filter((t) => t.deadline_id === id && !t.is_finals_recall && t.status === "PENDING" && !t.unscheduled);

function expectNothingLost(before: StudyTask[], after: StudyTask[]) {
  const kept = ids(after);
  expect(before.filter((t) => !kept.has(t.id))).toEqual([]);
}

function expectValid(tasks: StudyTask[], deadlines: DeadlineInput[]) {
  for (const d of deadlines) {
    const ladder = planned(tasks, d.id).sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
    for (const t of ladder) expect(t.scheduled_date < d.due_date).toBe(true);
    const levels = ladder.map((t) => t.level_target ?? 0);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
  }
}

describe("non-destructive planning", () => {
  it("rollover under a lighter profile keeps every session", () => {
    const before = college();
    const result = rolloverMissedTasks(before, { today: "2027-01-02", deadlines: trio, profile: P.standard });
    expectNothingLost(before, result.tasks);
    expectValid(result.tasks, trio);
    expect(result.tasks.some((t) => t.unscheduled)).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("gives a nearer exam added last its sessions", () => {
    const many = [1, 2, 3, 4].map((n) => exam(`m${n}`, "2027-01-03"));
    const base = build(many, { today: TODAY }).tasks;
    const urgent = exam("urgent", "2026-12-29");
    const result = addToSchedule(urgent, [...many, urgent], base, { today: TODAY });
    expectNothingLost(base, result.tasks);
    expect(planned(result.tasks, "urgent").length).toBeGreaterThan(0);
    expectValid(result.tasks, [...many, urgent]);
    for (const d of many) expect(planned(result.tasks, d.id).length).toBeGreaterThan(0);
  });

  it("moving a deadline loses nothing for other exams", () => {
    const before = college();
    const moved = { ...trio[2], due_date: "2026-12-30" };
    const result = rescheduleDeadline(trio[2], moved, before, {
      today: TODAY, deadlines: trio, profile: P.college,
    });
    expectNothingLost(before.filter((t) => t.deadline_id !== "c"), result.tasks);
    expect(planned(result.tasks, "c").length).toBeGreaterThan(0);
    expectValid(result.tasks, [trio[0], trio[1], moved]);
  });

  it("rebuilding keeps ids, finished work and hand-moved sessions", () => {
    const before = college().map((t, i): StudyTask =>
      i === 0 ? { ...t, status: "COMPLETED" } : i === 1 ? { ...t, is_manual_override: true } : t
    );
    const result = build(trio, { today: TODAY, existingTasks: before, profile: P.college });
    expectNothingLost(before, result.tasks);
    expect(result.tasks).toContain(before[0]);
    expect(result.tasks).toContain(before[1]);
  });

  it("never loses a weekly review across many rebuilds", () => {
    for (let run = 0; run < 100; run += 1) {
      const before = college();
      expectNothingLost(before, build(trio, { today: TODAY, existingTasks: before, profile: P.college }).tasks);
    }
  });

  it("keeps unfinished prep for an exam that has passed", () => {
    const before = college();
    const result = build(trio, { today: "2027-01-20", existingTasks: before, profile: P.college });
    expectNothingLost(before.filter((t) => t.deadline_id !== null), result.tasks);
  });

  it("warns about every upcoming exam left without time", () => {
    const crowd = Array.from({ length: 8 }, (_, i) => exam(`x${i}`, "2026-12-28"));
    const result = build(crowd, { today: TODAY });
    for (const d of crowd) {
      if (planned(result.tasks, d.id).length === 0) {
        expect(result.warnings.some((w) => w.deadline_id === d.id)).toBe(true);
      }
      expect(result.tasks.some((t) => t.deadline_id === d.id)).toBe(true);
    }
  });

  it("puts waiting sessions back once there is room", () => {
    const squeezed = rolloverMissedTasks(college(), {
      today: "2027-01-02", deadlines: trio, profile: P.standard,
    }).tasks;
    const waiting = squeezed.filter((t) => t.unscheduled).length;
    const roomier = rolloverMissedTasks(squeezed, {
      today: "2027-01-03", deadlines: trio, profile: P.intense,
    }).tasks;
    expectNothingLost(squeezed, roomier);
    expect(roomier.filter((t) => t.unscheduled).length).toBeLessThan(waiting);
  });
});
