import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase", () => ({ db: null }));

import type { DeadlineRecord } from "@/lib/firestore";
import { guideDeadlineIds } from "@/lib/studyGuideMatch";
import { withSavedMaterial } from "@/lib/tutorMaterials";

const entry = (id: string, extra: Partial<DeadlineRecord> = {}): DeadlineRecord => ({
  id,
  course_id: "c",
  title: id,
  type: "ASSIGNMENT",
  due_date: "",
  recommended_gem: "Concept Explorer",
  created_at: "",
  updated_at: "",
  ...extra,
});

describe("guideDeadlineIds", () => {
  it("adds the picked test and ignores one that was deleted", () => {
    const guide = entry("guide", { google_event_id: "gcm_1", covers_deadline_id: "exam" });
    expect(guideDeadlineIds([guide, entry("exam", { type: "EXAM" })], "gcm_1")).toEqual(["guide", "exam"]);
    expect(guideDeadlineIds([guide], "gcm_1")).toEqual(["guide"]);
  });
});

describe("tutor Vault material", () => {
  it("adds only items about the current topic", async () => {
    const result = await withSavedMaterial({
      uid: "u",
      materials: [],
      deadlineId: null,
      notesText: "",
      attachments: [],
      query: "photosynthesis",
      vault: [
        { title: "Leaves", text: "Photosynthesis happens in chloroplasts." },
        { title: "Trip", text: "Bring a packed lunch." },
      ],
    });
    expect(result.notesText).toContain("--- Leaves ---");
    expect(result.notesText).not.toContain("Trip");
  });
});
