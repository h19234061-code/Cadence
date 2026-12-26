import { describe, expect, it, vi } from "vitest";
import { planSave } from "@/features/vault/dedup";
import type { VaultDraft } from "@/features/vault/types";

vi.mock("@/lib/firebase", () => ({ db: null }));
import { classPost } from "@/lib/studyGuideMatch";

const draft: VaultDraft = {
  title: "Post", text: "enthalpy", classId: "c", topic: "materials", sourceType: "notes",
  materialRole: "notes", visualRefs: [], schedule: null, scope: "", externalSourceId: "classroom-material:1:2",
};

describe("removed Vault items", () => {
  it("does not bring back a deleted post on the next sync", async () => {
    const first = await planSave([draft], [], "2026-12-26");
    const gone = { ...first.writes[0].entry, removed: "deleted" as const };
    const again = await planSave([{ ...draft, text: "edited" }], [gone], "2026-12-27");
    expect(again.writes).toHaveLength(0);
  });

  it("keeps an unrelated item on the Removed list when it changes", async () => {
    const first = await planSave([draft], [], "2026-12-26");
    const off = { ...first.writes[0].entry, removed: "unrelated" as const };
    const again = await planSave([{ ...draft, text: "edited" }], [off], "2026-12-27");
    expect(again.writes[0].entry.removed).toBe("unrelated");
  });

  it("flags posts with attachments that can't be read", () => {
    expect(classPost("gcm_1", null, "T", "", [{}]).hasOther).toBe(true);
  });
});
