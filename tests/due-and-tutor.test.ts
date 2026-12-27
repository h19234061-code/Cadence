import { withSavedMaterial as send } from "@/lib/tutorMaterials";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { classroomDueDate } from "@/lib/googleSync";
import type { MaterialRecord } from "@/lib/materials";
import { withSavedMaterial } from "@/lib/tutorMaterials";

vi.mock("@/lib/firebase", () => ({ db: null, signInForGoogleSync: vi.fn() }));

describe("Classroom due dates", () => {
  const zone = process.env.TZ;
  beforeAll(() => void (process.env.TZ = "America/New_York"));
  afterAll(() => void (process.env.TZ = zone));

  it("reads the UTC due time as the student's own day", () => {
    const date = { year: 2027, month: 1, day: 11 };
    // 04:59 UTC on the 11th is 11:59pm on the 10th in New York.
    expect(classroomDueDate(date, { hours: 4, minutes: 59 })).toBe("2027-01-10");
    expect(classroomDueDate(date, { hours: 18 })).toBe("2027-01-11");
    expect(classroomDueDate(date, undefined)).toBe("2027-01-11");
    expect(classroomDueDate(undefined, undefined)).toBe("");
  });
});

const note = (id: string, name: string, text: string, deadlines: string[]): MaterialRecord => ({
  id, course_id: "c", deadline_ids: deadlines, name, kind: "note", mime_type: "text/plain",
  size_bytes: text.length, text, chunk_count: 0, created_at: "", updated_at: "",
});

describe("tutor material", () => {
  const send = (materials: MaterialRecord[], query: string) =>
    withSavedMaterial({ uid: "u", materials, deadlineId: "exam", notesText: "", attachments: [], query });

  it("puts the current topic first and stays inside the limit", async () => {
    const { notesText } = await send(
      [
        note("1", "Old", "kinematics ".repeat(1800), ["exam"]),
        note("2", "Waves", "interference ".repeat(1500), ["exam"]),
      ],
      "explain interference"
    );
    expect(notesText.startsWith("--- Waves ---")).toBe(true);
    expect(notesText.length).toBeLessThanOrEqual(80_000);
  });

  it("includes a matched class file saved under another item only when it fits the topic", async () => {
    const files = [note("1", "Auto: Optics", "refraction and lenses", ["guide"])];
    expect((await send(files, "refraction")).notesText).toContain("lenses");
    expect((await send(files, "momentum")).notesText).toBe("");
  });
});

describe("old copies of synced files", () => {
  it("are skipped when the file itself is saved", async () => {
    const copy = { id: "1", name: "Auto: Optics", kind: "note" as const, text: "OLD refraction", deadline_ids: ["d"], course_id: "c" };
    const result = await send({
      uid: "u", materials: [copy as never], deadlineId: "d", notesText: "", attachments: [],
      query: "refraction", vault: [{ title: "Optics", text: "NEW refraction" }],
    });
    expect(result.notesText).toContain("NEW");
    expect(result.notesText).not.toContain("OLD");
  });
});
