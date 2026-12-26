import { describe, expect, it, vi } from "vitest";
import {
  addToSchedule,
  buildScheduleForDeadlines as build,
  type DeadlineInput,
} from "@/lib/scheduler";
import { settleWrite, getWriteStatus } from "@/lib/settleWrite";
import { withSavedMaterial } from "@/lib/tutorMaterials";

vi.mock("@/lib/firebase", () => ({ db: null }));

const exam = (id: string, due: string): DeadlineInput => ({
  id, course_id: `c_${id}`, title: id, type: "EXAM", due_date: due,
});
const chem = exam("chem", "2027-01-02");
const started = () =>
  build([chem], { today: "2026-12-26" }).tasks.map((t) =>
    t.scheduled_date <= "2026-12-28" ? { ...t, status: "COMPLETED" as const } : t
  );

describe("adding a deadline", () => {
  it("keeps finished sessions and every other session's id", () => {
    const existing = started();
    const bio = exam("bio", "2026-12-29");
    const result = addToSchedule(bio, [chem, bio], existing, { today: "2026-12-29" });
    for (const task of existing) {
      if (task.status === "COMPLETED") expect(result.tasks).toContain(task);
      else expect(result.tasks.map((t) => t.id)).toContain(task.id);
    }
    expect(result.tasks.some((t) => t.deadline_id === "bio")).toBe(true);
  });

  it("keeps sessions that exceed the limits off the calendar and warns", () => {
    const exams = [1, 2, 3, 4, 5, 6].map((n) => exam(`e${n}`, "2026-12-30"));
    const result = build(exams, { today: "2026-12-25" });
    expect(result.tasks.filter((t) => !t.is_finals_recall && !t.unscheduled).length).toBeLessThan(30);
    expect(result.warnings.some((w) => w.message.startsWith("Not planned"))).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

describe("full rebuild", () => {
  it("continues the ladder from the next level", () => {
    const left = build([chem], { today: "2026-12-29", existingTasks: started() }).tasks.filter(
      (t) => t.status === "PENDING" && !t.is_finals_recall
    );
    expect(left.map((t) => t.scheduled_date)).toEqual([
      "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01",
    ]);
    expect(left[0].stage_name).toBe("Level 5");
  });

  it("keeps the recalls of an exam that has passed", () => {
    const first = build([chem], { today: "2026-12-26" }).tasks;
    const later = build([chem], { today: "2027-01-05", existingTasks: first }).tasks;
    expect(later.filter((t) => t.is_finals_recall)).toHaveLength(2);
  });
});

describe("offline writes", () => {
  it("stops waiting, then clears once the server answers", async () => {
    vi.useFakeTimers();
    let done = () => {};
    const settled = settleWrite(new Promise<void>((resolve) => { done = resolve; }));
    await vi.advanceTimersByTimeAsync(3000);
    await settled;
    expect(getWriteStatus().waiting).toBe(1);
    done();
    await vi.advanceTimersByTimeAsync(0);
    expect(getWriteStatus().waiting).toBe(0);
    vi.useRealTimers();
  });

  it("still rejects a write that fails straight away", async () => {
    await expect(settleWrite(Promise.reject(new Error("denied")))).rejects.toThrow("denied");
  });
});

describe("saved material in the tutor", () => {
  it("adds the test's notes and files to the message", async () => {
    const base = { course_id: "c", deadline_ids: ["d1"], size_bytes: 1, chunk_count: 1, created_at: "", updated_at: "" };
    const result = await withSavedMaterial({
      uid: "u",
      deadlineId: "d1",
      notesText: "mine",
      attachments: [],
      materials: [
        { ...base, id: "n", name: "Notes", kind: "note", mime_type: "text/plain", text: "enthalpy" },
        { ...base, id: "f", name: "slides.pdf", kind: "file", mime_type: "application/pdf", text: "" },
      ],
      load: async () => "QUJD",
    });
    expect(result.notesText).toContain("enthalpy");
    expect(result.attachments.map((a) => a.name)).toEqual(["slides.pdf"]);
  });
});
