// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { classPost, matchStudyGuides } from "@/lib/studyGuideMatch";
import { approveScan, readMissing, saveMissing, setHidden } from "@/lib/missingFiles";

const mocks = vi.hoisted(() => ({ note: vi.fn(), link: vi.fn(), save: vi.fn(), unrelated: vi.fn(), deleted: new Set<string>() }));

vi.mock("@/lib/geminiKey", () => ({ readGeminiKey: () => "k".repeat(30) }));
vi.mock("@/lib/materials", () => ({
  fetchMaterials: async () => [], loadMaterialFile: vi.fn(), saveNoteMaterial: mocks.note,
  saveFileMaterial: vi.fn(), deleteMaterial: vi.fn(), attachMaterialToItem: vi.fn(), MATERIAL_MAX_NOTE_CHARS: 20_000,
}));
vi.mock("@/lib/firestore", () => ({ setGuideExam: mocks.link }));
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
  mocks.link.mockReset();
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

const run = (extra: Array<Record<string, string>> = []) =>
  matchStudyGuides({
    uid: "u", token: "t", today: "2027-01-01",
    courses: [course("a", "Art"), course("p", "Physics")],
    deadlines: [{
      id: "d", course_id: "p", title: "Study guide", type: "ASSIGNMENT", due_date: "", google_event_id: "gcm_g",
      recommended_gem: "Concept Explorer", created_at: "", updated_at: "",
    }, ...(extra as never[])],
    classFiles: [
      { courseName: "Art", posts: [classPost("gcm_x", "s:x", "Study guide", "", file("locked"))] },
      { courseName: "Physics", posts: [
        classPost("gcm_g", "s:g", "Study guide", "", file("guide")),
        classPost("gcm_n", "s:n", "Lesson", "notes", file("lesson")),
      ] },
    ],
  });

const savedNames = () => mocks.note.mock.calls.map(([p]) => p.name);

describe("study guide matching", () => {
  it("keeps going when one class's guide can't be opened", async () => {
    const message = await run();
    expect(message).toContain("blocked");
    expect(savedNames()).toHaveLength(1);
    expect(savedNames()[0]).toMatch(/^Auto: Study guide - Study guide \[/);
  });

  it("keeps two same-title study guides from different Classroom posts separate", async () => {
    const deadlines = [
      { id: "guide-a", course_id: "p", title: "Study guide", type: "ASSIGNMENT" as const, due_date: "", google_event_id: "gcm_a", recommended_gem: "Concept Explorer" as const, created_at: "", updated_at: "" },
      { id: "guide-b", course_id: "p", title: "Study guide", type: "ASSIGNMENT" as const, due_date: "", google_event_id: "gcm_b", recommended_gem: "Concept Explorer" as const, created_at: "", updated_at: "" },
    ];
    await matchStudyGuides({
      uid: "u", token: "t", today: "2027-01-01", courses: [course("p", "Physics")], deadlines,
      classFiles: [{
        courseName: "Physics",
        posts: [
          classPost("gcm_a", "s:a", "Study guide", "waves and interference", []),
          classPost("gcm_b", "s:b", "Study guide", "atoms and molecules", []),
        ],
      }],
    });
    expect(savedNames()).toHaveLength(2);
    expect(new Set(savedNames()).size).toBe(2);
    expect(mocks.note.mock.calls.map(([p]) => p.text)).toEqual(["waves and interference", "atoms and molecules"]);
  });

  it("links a guide to the only upcoming test and saves it there", async () => {
    await run([{ id: "e", course_id: "p", title: "Physics Midterm", type: "EXAM", due_date: "2027-01-20" }]);
    expect(mocks.link).toHaveBeenCalledWith("u", "d", "e");
    const guide = mocks.note.mock.calls.map(([p]) => p).filter((p) => p.name.includes("Study guide"));
    expect(guide[0].text).toContain("waves and interference");
  });

  it("names the files it skipped and says why", async () => {
    const base = fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
      url.includes("/lesson") && url.includes("fields=")
        ? new Response(JSON.stringify({ mimeType: "application/msword" }))
        : base(url, init)
    );
    // One short line; the name and reason are on the missing files list.
    expect(await run()).toContain("2 items couldn't be read");
    expect(readMissing("u", "p")?.items[0]).toMatchObject({ name: "lesson", why: "old .doc format, save it as .docx or PDF" });
  });

  it("says why the AI failed and stops asking after two tries", async () => {
    const base = fetch;
    let asked = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url !== "/api/study-guide") return base(url, init);
      asked += 1;
      return new Response(JSON.stringify({ error: "Google's AI is overloaded right now." }), { status: 502 });
    });
    const more = ["gcm_h", "gcm_i"].map((id) => classPost(id, null, "Study guide", "waves", []));
    const message = await matchStudyGuides({
      uid: "u", token: "t", today: "2027-01-01", courses: [course("p", "Physics")], deadlines: [],
      classFiles: [{ courseName: "Physics", posts: [classPost("gcm_g", null, "Study guide", "waves", []), ...more] }],
    });
    expect(message).toContain("The AI wasn't available");
    expect(asked).toBe(2);
  });

  it("saves and sorts files without Gemini when the guide names its topics", async () => {
    let asked = 0;
    const base = fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === "/api/study-guide") asked += 1;
      if (url.includes("/guide") && !url.includes("fields=")) return new Response("Topic 2: Naming Compounds; Topic 3: Waves");
      return base(url, init);
    });
    await run();
    expect(asked).toBe(0);
    expect(mocks.save.mock.calls.flatMap(([, drafts]) => drafts)).toMatchObject([{ externalSourceId: "classroom-file:lesson" }]);
  });

  it("saves the guide once, so deleting it sticks", async () => {
    await run();
    mocks.note.mockClear();
    await run();
    expect(savedNames().some((name) => name.startsWith("Auto: Study guide - Study guide ["))).toBe(false);
  });

  it("lists files it couldn't save, with the reason", async () => {
    const base = fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
      url.includes("/lesson") && url.includes("fields=")
        ? new Response(JSON.stringify({ mimeType: "application/msword" }))
        : base(url, init)
    );
    await run();
    expect(readMissing("u", "p")?.items).toEqual([
      { id: "lesson", name: "lesson", why: "old .doc format, save it as .docx or PDF", scan: false },
    ]);
  });

  it("lists files when saving fails", async () => {
    mocks.save.mockImplementation(async (_uid: string, drafts: Array<{ externalSourceId: string }>) =>
      drafts[0].externalSourceId.startsWith("classroom-file:")
        ? { ok: false, error: { message: "offline" } }
        : { ok: true, value: {} }
    );
    await run();
    expect(readMissing("u", "p")?.items.map((i) => i.id)).toEqual(["lesson"]);
  });

  it("saves the files of a class without a study guide, and lists only its links", async () => {
    const message = await matchStudyGuides({
      uid: "u", token: "t", today: "2027-01-01", courses: [course("p", "Physics")], deadlines: [],
      classFiles: [{ courseName: "Physics", posts: [
        classPost("gcm_n", null, "Lesson", "", [...file("lesson"), {}]),
      ] }],
    });
    expect(message).toBe(" Class files are ready.");
    expect(mocks.save.mock.calls[0][1]).toMatchObject([{ externalSourceId: "classroom-file:lesson", topic: "Unsorted" }]);
    expect(readMissing("u", "p")?.items.map((i) => i.id)).toEqual(["link:gcm_n"]);
  });

  it("reads Google Sheets and follows Drive shortcuts", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("/short?fields=")) {
        return new Response(JSON.stringify({ mimeType: "application/vnd.google-apps.shortcut", shortcutDetails: { targetId: "sheet" } }));
      }
      if (url.includes("fields=")) return new Response(JSON.stringify({ mimeType: "application/vnd.google-apps.spreadsheet" }));
      return new Response(url.includes("/sheet/export?mimeType=text%2Fcsv") ? "methane,CH4" : "", { status: 200 });
    });
    await matchStudyGuides({
      uid: "u", token: "t", today: "2027-01-01", courses: [course("p", "Physics")], deadlines: [],
      classFiles: [{ courseName: "Physics", posts: [classPost("gcm_n", null, "Lesson", "", file("short"))] }],
    });
    expect(mocks.save.mock.calls[0][1]).toMatchObject([{ externalSourceId: "classroom-file:short", text: "methane,CH4" }]);
  });

  it("keeps older entries after a partial load, and what you hid", () => {
    saveMissing("u", "p", [{ id: "a", name: "a", why: "x" }], false);
    setHidden("u", "p", ["a"]);
    saveMissing("u", "p", [], true);
    expect(readMissing("u", "p")).toMatchObject({ items: [{ id: "a" }], hidden: ["a"], incomplete: true });
    saveMissing("u", "p", [], false);
    expect(readMissing("u", "p")?.items).toEqual([]);
  });

  it("reads a photo with AI only after you approve it, and only once", async () => {
    const base = fetch;
    let reads = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === "/api/cards") {
        reads++;
        return new Response(JSON.stringify({ text: "Ethane has two carbons" }));
      }
      if (url.includes("/lesson") && url.includes("fields=")) return new Response(JSON.stringify({ mimeType: "image/png" }));
      return base(url, init);
    });
    window.localStorage.setItem("cadence_gemini_key", "k");
    await run();
    expect(reads).toBe(0);
    expect(readMissing("u", "p")?.items).toMatchObject([{ id: "lesson", scan: true }]);
    approveScan("u", "p", "lesson");
    await run();
    await run();
    expect(reads).toBe(1);
    expect(readMissing("u", "p")?.items).toEqual([]);
  });
});
