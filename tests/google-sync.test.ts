import { beforeEach, describe, expect, it, vi } from "vitest";
import { matchesIgnoreWord, shouldSkipName } from "@/lib/classify";
import type { DeadlineRecord, StudyTaskRecord } from "@/lib/firestore";
import { describeSyncResult, syncGoogleCalendarAndClassroom } from "@/lib/googleSync";
import { buildScheduleForDeadlines } from "@/lib/scheduler";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  save: vi.fn(),
  saveClasses: vi.fn(),
  words: [] as string[],
  offClasses: [] as string[],
  vault: vi.fn(),
  snap: { courses: [] as unknown[], deadlines: [] as unknown[], tasks: [] as unknown[] },
}));

vi.mock("@/lib/firebase", () => ({
  signInForGoogleSync: async () => ({ accessToken: "t", userCredential: { user: { uid: "u1" } } }),
}));
vi.mock("@/lib/firestore", () => ({
  createDeadlineWithSchedule: mocks.create,
  syncScheduleChanges: mocks.save,
  scheduleTbdDeadline: vi.fn(),
  saveCourse: async () => {},
  fetchDashboardSnapshot: async () => mocks.snap,
}));
vi.mock("@/lib/settings", () => ({
  fetchSyncPreferences: async () => ({
    ignore_keywords: mocks.words, ignored_event_ids: [],
    ignored_class_ids: mocks.offClasses, classroom_classes: [{ id: "g1", name: "History" }],
  }),
  saveClassroomClasses: mocks.saveClasses,
}));
vi.mock("@/features/vault/announcements", () => ({
  fetchAnnouncements: async () => ({ status: "ok", items: [] }),
}));
vi.mock("@/features/vault/repository", () => ({ saveVaultItems: mocks.vault }));

const TODAY = new Date().toLocaleDateString("en-CA");
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA");

interface FakeEvent { recurringEventId?: string; id: string; summary: string; start: { date: string } }
interface FakeWork { id: string; title: string; dueDate: { year: number; month: number; day: number } }

interface FakeMaterial { id: string; title: string; creationTime: string }

function google(events: FakeEvent[], work: FakeWork[] = [], materials: FakeMaterial[] = []) {
  vi.stubGlobal("fetch", async (url: string) => {
    const body = url.includes("calendarList") ? { items: [{ id: "c", summary: "School" }] }
      : url.includes("/events") ? { items: events }
      : url.includes("studentSubmissions") ? {}
      : url.includes("/courseWorkMaterials") ? { courseWorkMaterial: materials }
      : url.includes("/courseWork") ? { courseWork: work }
      : { courses: [{ id: "g1", name: "History" }] };
    return new Response(JSON.stringify(body));
  });
}

const event = (id: string, summary: string, days: number): FakeEvent => ({
  id, summary, start: { date: inDays(days) },
});
const work = (id: string, title: string): FakeWork => {
  const [year, month, day] = inDays(5).split("-").map(Number);
  return { id, title, dueDate: { year, month, day } };
};

const run = (deadlines: DeadlineRecord[] = [], tasks: StudyTaskRecord[] = []) => (
  (mocks.snap = { courses: [], deadlines, tasks }),
  syncGoogleCalendarAndClassroom({
    uid: "u1", today: TODAY, courses: [], deadlines, tasks, weaknessLogs: [],
  })
);

const titles = (list: DeadlineRecord[]) => list.map((d) => d.title);

const exam = (due: string, googleDue?: string): DeadlineRecord => ({
  id: "d1", course_id: "c1", title: "Physics exam", type: "EXAM", due_date: due,
  google_event_id: "e1", google_due_date: googleDue,
  recommended_gem: "Science Mastery Tutor", created_at: "", updated_at: "",
});

beforeEach(() => {
  mocks.words = [];
  mocks.offClasses = [];
  mocks.vault.mockReset().mockResolvedValue({ ok: true, value: { addedCount: 0 } });
  mocks.create.mockReset().mockImplementation(async (p) => ({
    deadline: { id: p.googleEventId, course_id: p.course.id, title: p.deadlineTitle, due_date: p.dueDate, google_event_id: p.googleEventId },
    tasks: p.existingTasks,
  }));
  mocks.saveClasses.mockReset().mockResolvedValue(undefined);
  mocks.save.mockReset().mockImplementation(async (p) => {
    mocks.snap = { ...mocks.snap, tasks: p.nextTasks };
    return p.nextTasks;
  });
});

describe("skip words", () => {
  it("imports a 9am midterm even with 9a as a skip word", async () => {
    mocks.words = ["9a"];
    google([event("e1", "Midterm 9am", 4)]);
    expect(titles((await run()).deadlines)).toEqual(["Midterm 9am"]);
  });

  it("keeps a test on the 16th, and coursework that has built-in words or old years", async () => {
    mocks.words = ["6th"];
    google([], [work("1", "Test on the 16th"), work("2", "Break-even analysis"),
      work("3", "2015 Paris Agreement essay"), work("4", "Reading for the 6th")]);
    expect(titles((await run()).deadlines)).toEqual(
      ["Test on the 16th", "Break-even analysis", "2015 Paris Agreement essay"]);
  });

  it("matches whole words, with plurals for built-in words only", () => {
    expect(shouldSkipName("Birthdays")).toBe(true);
    expect(shouldSkipName("Holidays in Lebanon")).toBe(true);
    expect(shouldSkipName("Cost breakdown quiz")).toBe(false);
    expect(matchesIgnoreWord("Gymnastics", ["gym"])).toBe(false);
    expect(matchesIgnoreWord("Gym, 5pm", ["gym"])).toBe(true);
  });
});

describe("calendar events", () => {
  it("lists a dentist visit for picking instead of importing it", async () => {
    google([event("e1", "Dentist", 3)]);
    const result = await run();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(result.picks.map((p) => p.title)).toEqual(["Dentist"]);
  });
});

describe("calendar pagination page cap", () => {
  it("stops after 20 pages and reports an incomplete calendar sync", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("calendarList")) return new Response(JSON.stringify({ items: [{ id: "c", summary: "School" }] }));
      if (url.includes("/events")) {
        calls += 1;
        return new Response(JSON.stringify({ items: [], nextPageToken: `page-${calls}` }));
      }
      if (url.includes("/courses?")) return new Response(JSON.stringify({ courses: [] }));
      return new Response(JSON.stringify({}));
    });

    const result = await run();
    expect(calls).toBe(20);
    expect(result.failedSources).toContain("School");
    expect(describeSyncResult(result)).toContain("Sync incomplete");
  });
});

describe("calendar pagination safety", () => {
  it("stops and reports an incomplete sync when Google repeats a page token", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("calendarList")) return new Response(JSON.stringify({ items: [{ id: "c", summary: "School" }] }));
      if (url.includes("/events")) {
        calls += 1;
        return new Response(JSON.stringify({ items: [], nextPageToken: "same-token" }));
      }
      if (url.includes("/courses?")) return new Response(JSON.stringify({ courses: [] }));
      return new Response(JSON.stringify({}));
    });

    const result = await run();
    expect(calls).toBe(2);
    expect(result.failedSources).toContain("School");
    expect(describeSyncResult(result)).toContain("Sync incomplete");
  });

  it("marks malformed calendar JSON as incomplete instead of throwing", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("calendarList")) return new Response(JSON.stringify({ items: [{ id: "c", summary: "School" }] }));
      if (url.includes("/events")) return new Response("{not-json");
      if (url.includes("/courses?")) return new Response(JSON.stringify({ courses: [] }));
      return new Response(JSON.stringify({}));
    });

    const result = await run();
    expect(result.failedSources).toContain("School");
  });
});

describe("repeating events", () => {
  it("lists a weekly lab once instead of importing each slot", async () => {
    google([1, 8].map((n) => ({ ...event(`lab_${n}`, "Chem Lab", n), recurringEventId: "lab" })));
    const result = await run();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(result.picks.map((p) => p.title)).toEqual(["Chem Lab"]);
  });
});

describe("moved dates", () => {
  const plan = (deadline: DeadlineRecord) =>
    buildScheduleForDeadlines([deadline], { today: TODAY }).tasks.map((t) => ({
      ...t, created_at: "", updated_at: "",
    }));

  it("updates the deadline and rebuilds its tasks, past the 30 day window too", async () => {
    const old = exam(inDays(10), inDays(10));
    const tasks = plan(old);
    google([event("e1", "Physics exam", 45)]);
    const result = await run([old], tasks);

    expect(result.updatedCount).toBe(1);
    expect(result.deadlines).toHaveLength(1);
    expect(result.deadlines[0].due_date).toBe(inDays(45));
    expect(result.tasks.map((t) => t.scheduled_date)).not.toEqual(tasks.map((t) => t.scheduled_date));
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("updates a deadline imported before google_due_date existed", async () => {
    google([event("e1", "Physics exam", 12)]);
    expect((await run([exam(inDays(10))])).deadlines[0].due_date).toBe(inDays(12));
  });

  it("keeps a date you changed in Cadence while Google is unchanged", async () => {
    google([event("e1", "Physics exam", 10)]);
    const result = await run([exam(inDays(14), inDays(10))]);
    expect(result.deadlines[0].due_date).toBe(inDays(14));
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("class materials", () => {
  const material = (id: string, title: string, daysAgo = 1): FakeMaterial => ({
    id, title, creationTime: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
  });

  it("keeps ordinary words in Classroom class names and preserves section names", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("calendarList")) return new Response(JSON.stringify({ items: [] }));
      if (url.includes("/courses?")) return new Response(JSON.stringify({
        courses: [{ id: "g-break", name: "Break-even Studies - Section 9A" }],
      }));
      if (url.includes("studentSubmissions")) return new Response(JSON.stringify({ studentSubmissions: [] }));
      if (url.includes("courseWorkMaterials")) return new Response(JSON.stringify({ courseWorkMaterial: [] }));
      if (url.includes("/courseWork?")) return new Response(JSON.stringify({ courseWork: [work("lesson-1", "Economics assignment")] }));
      return new Response(JSON.stringify({}));
    });

    const result = await run();
    expect(result.courses.map((c) => c.name)).toContain("Break-even Studies - Section 9A");
    expect(result.deadlines).toHaveLength(1);
  });

  it("imports a study guide as an undated assignment, even with no coursework", async () => {
    google([], [], [material("1", "Math Midterm Study Guide")]);
    const result = await run();
    expect(result.tbdImportedCount).toBe(1);
    expect(mocks.create.mock.calls[0][0]).toMatchObject({
      deadlineType: "ASSIGNMENT", isTbd: true, googleEventId: "gcm_1",
    });
  });

  it("does not deduplicate same-title, same-date coursework across different classes", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("calendarList")) return new Response(JSON.stringify({ items: [] }));
      if (url.includes("/courses?")) return new Response(JSON.stringify({
        courses: [{ id: "g1", name: "History" }, { id: "g2", name: "Science" }],
      }));
      if (url.includes("studentSubmissions")) return new Response(JSON.stringify({ studentSubmissions: [] }));
      if (url.includes("courseWorkMaterials")) return new Response(JSON.stringify({ courseWorkMaterial: [] }));
      if (url.includes("/courses/g1/courseWork?")) return new Response(JSON.stringify({ courseWork: [work("shared-1", "Research essay")] }));
      if (url.includes("/courses/g2/courseWork?")) return new Response(JSON.stringify({ courseWork: [work("shared-2", "Research essay")] }));
      return new Response(JSON.stringify({}));
    });

    const result = await run();
    expect(result.deadlines).toHaveLength(2);
    expect(result.deadlines.map((d) => d.google_event_id)).toEqual(["gcw_shared-1", "gcw_shared-2"]);
    expect(new Set(result.deadlines.map((d) => d.course_id)).size).toBe(2);
  });

  it("keeps same-named materials apart and skips old or already imported ones", async () => {
    google([], [], [material("1", "Study Guide"), material("2", "Study Guide"), material("3", "Notes", 120)]);
    const first = await run();
    expect(first.deadlines.map((d) => d.google_event_id)).toEqual(["gcm_1", "gcm_2"]);

    mocks.create.mockClear();
    await run(first.deadlines);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("switched-off classes", () => {
  it("imports nothing from a class that is switched off", async () => {
    mocks.offClasses = ["g1"];
    google([], [work("1", "History essay")], [
      { id: "2", title: "Study Guide", creationTime: new Date().toISOString() },
    ]);
    await run();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("study guides and the Vault", () => {
  it("queues only the study guide and files every material under its class", async () => {
    const now = new Date().toISOString();
    google([], [], [
      { id: "1", title: "Unit 3 worksheet", creationTime: now },
      { id: "2", title: "Lecture notes", creationTime: now },
      { id: "3", title: "Midterm review sheet", creationTime: now },
    ]);
    const result = await run();
    expect(titles(result.deadlines)).toEqual(["Midterm review sheet"]);
    const drafts = mocks.vault.mock.calls[0][1] as Array<{ title: string; classId: string }>;
    expect(drafts).toHaveLength(3);
    expect(drafts.every((d) => d.classId === result.courses[0].id)).toBe(true);
  });
});

describe("sync failures", () => {

  it("does not import coursework when turned-in submission status cannot be checked", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("calendarList")) return new Response(JSON.stringify({ items: [] }));
      if (url.includes("/courses?")) return new Response(JSON.stringify({ courses: [{ id: "g1", name: "History" }] }));
      if (url.includes("studentSubmissions")) return new Response("unavailable", { status: 503 });
      if (url.includes("/courseWorkMaterials")) return new Response(JSON.stringify({ courseWorkMaterial: [] }));
      if (url.includes("/courseWork?")) return new Response(JSON.stringify({ courseWork: [work("1", "History essay")] }));
      return new Response(JSON.stringify({}));
    });

    const result = await run();
    expect(result.failedSources).toContain("History");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("does not replace the remembered class list when the Classroom list request fails", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("calendarList")) return new Response(JSON.stringify({ items: [] }));
      if (url.includes("/courses?")) return new Response("unavailable", { status: 503 });
      return new Response(JSON.stringify({}));
    });

    const result = await run();
    expect(result.failedSources).toContain("Classroom");
    expect(mocks.saveClasses).not.toHaveBeenCalled();
  });

  it("says the sync is incomplete instead of up to date", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("calendarList")) return new Response(JSON.stringify({ items: [] }));
      throw new Error("offline");
    });
    const result = await run();
    expect(result.failedSources).toContain("Classroom");
    expect(describeSyncResult(result)).toContain("Sync incomplete");
    expect(describeSyncResult(result)).not.toContain("Already up to date");
  });
});
