// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { classPost, matchStudyGuides } from "@/lib/studyGuideMatch";

const mocks = vi.hoisted(() => ({ note: vi.fn(), save: vi.fn(), unrelated: vi.fn(), deleted: new Set<string>() }));

vi.mock("@/lib/geminiKey", () => ({ readGeminiKey: () => "k".repeat(30) }));
vi.mock("@/lib/materials", () => ({
  fetchMaterials: async () => [], loadMaterialFile: vi.fn(), saveNoteMaterial: mocks.note,
}));
vi.mock("@/features/vault/repository", () => ({
  saveVaultItems: mocks.save, setUnrelated: mocks.unrelated,
  deletedSources: async () => ({ ok: true, value: mocks.deleted }),
}));

const file = (id: string) => [{ driveFile: { driveFile: { id, title: id } } }];
const course = (id: string, name: string) => ({
  id, name, color: "", active_school_year: "", recommended_gem: "Concept Explorer" as const, created_at: "", updated_at: "",
});

beforeEach(() => {
  // Newer Node versions have their own localStorage that hides jsdom's and is undefined.
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  mocks.deleted = new Set();
  mocks.note.mockReset().mockImplementation(async (p) => ({ name: p.name, deadline_ids: [p.deadlineId] }));
  mocks.save.mockReset().mockResolvedValue({ ok: true, value: {} });
  mocks.unrelated.mockReset().mockResolvedValue({ ok: true, value: 0 });
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    if (url === "/api/study-guide") {
      const body = JSON.parse(init?.body ?? "{}") as { guide?: unknown; items?: Array<{ id: string }> };
      return new Response(
        JSON.stringify(body.guide ? { topics: ["waves"] } : { matches: body.items?.map((i) => ({ id: i.id, topics: [0] })) })
      );
    }
    if (url.includes("/locked")) return new Response("", { status: 403 });
    if (url.includes("fields=")) return new Response(JSON.stringify({ mimeType: "application/vnd.google-apps.document" }));
    return new Response("waves and interference");
  });
});

const run = () =>
  matchStudyGuides({
    uid: "u", token: "t", today: "2027-01-01",
    courses: [course("a", "Art"), course("p", "Physics")],
    deadlines: [{
      id: "d", course_id: "p", title: "Study guide", type: "ASSIGNMENT", due_date: "", google_event_id: "gcm_g",
      recommended_gem: "Concept Explorer", created_at: "", updated_at: "",
    }],
    classFiles: [
      { courseName: "Art", posts: [classPost("gcm_x", "s:x", "Study guide", "", file("locked"))] },
      { courseName: "Physics", posts: [
        classPost("gcm_g", "s:g", "Study guide", "", file("guide")),
        classPost("gcm_n", "s:n", "Lesson", "notes", file("lesson")),
      ] },
    ],
  });

describe("study guide matching", () => {
  it("keeps going when one class's guide can't be opened", async () => {
    const message = await run();
    expect(message).toContain("blocked");
    expect(mocks.note).toHaveBeenCalledTimes(1);
  });

  it("doesn't bring a deleted file back into the tutor's material", async () => {
    mocks.deleted = new Set(["classroom-file:lesson"]);
    await run();
    expect(mocks.note).not.toHaveBeenCalled();
  });
});
