import { describe, expect, it } from "vitest";
import { cleanTitle, fetchAnnouncements, isRelevant } from "@/features/vault/announcements";
import { checkBacklog, HARD_CAP, SOFT_CAP } from "@/features/vault/backlog";
import { extractSchedule } from "@/features/vault/dates";
import { planSave } from "@/features/vault/dedup";
import { matchClass } from "@/features/vault/matcher";
import { buildQueue, type AssessmentKind, type QueueItem } from "@/features/vault/priority";
import { retrieveMaterials } from "@/features/vault/retrieval";
import { suggestMaterialRole } from "@/features/vault/roles";
import {
  DEFAULT_ALIASES,
  MAX_TEXT_CHARS,
  mergeAliases,
  stripVisuals,
  toSlug,
} from "@/features/vault/text";
import { UNASSIGNED, type IndexEntry, type VaultDraft, type VaultFile } from "@/features/vault/types";

const now = new Date(2026, 11, 24, 12, 0, 0);

const baseDraft: VaultDraft = {
  title: "HW 1",
  text: "Solve 1 to 5",
  classId: "c1",
  topic: "Calc",
  sourceType: "notes",
  materialRole: "worksheets",
  visualRefs: [],
  schedule: null,
  scope: "",
  externalSourceId: "gc_1",
};

const makeFile = (overrides: Partial<VaultFile> = {}): VaultFile => ({
  id: "f1",
  title: "File",
  text: "Practice content",
  classId: "c1",
  topicSlug: "calculus",
  sourceType: "notes",
  materialRole: "worksheets",
  visualRefs: [],
  schedule: null,
  scope: "",
  externalSourceId: null,
  contentHash: "h1",
  truncated: false,
  decayState: "fresh",
  difficultyTier: "foundational",
  createdAt: "2026-12-20T00:00:00Z",
  updatedAt: "2026-12-20T00:00:00Z",
  ...overrides,
});

const makeQueueItem = (overrides: Partial<QueueItem> = {}): QueueItem => ({
  id: "item",
  kind: "quiz",
  dueAt: new Date(2027, 0, 15, 12).toISOString(),
  unassistedCheckRequired: false,
  decayState: "fresh",
  confidenceScore: 0.5,
  minutes: 10,
  ...overrides,
});

describe("priority queue", () => {
  it("orders strictly by assessment tier: final/midterm > test > quiz > project/lab_report > decay_only", () => {
    const kinds: AssessmentKind[] = [
      "decay_only",
      "lab_report",
      "project",
      "quiz",
      "test",
      "midterm",
      "final",
    ];
    const items = kinds.map((kind) => makeQueueItem({ id: kind, kind }));
    const out = buildQueue(items, 120, now);
    const order = out.queue.map((i) => i.kind);
    expect(order.indexOf("final")).toBeLessThan(order.indexOf("test"));
    expect(order.indexOf("midterm")).toBeLessThan(order.indexOf("test"));
    expect(order.indexOf("test")).toBeLessThan(order.indexOf("quiz"));
    expect(order.indexOf("quiz")).toBeLessThan(order.indexOf("project"));
    expect(order.indexOf("quiz")).toBeLessThan(order.indexOf("lab_report"));
    expect(order.indexOf("project")).toBeLessThan(order.indexOf("decay_only"));
    expect(order.indexOf("lab_report")).toBeLessThan(order.indexOf("decay_only"));
  });

  it("breaks same-tier ties by deadline urgency, then unassistedCheckRequired/overdue, then confidence", () => {
    const soon = new Date(2026, 11, 26, 12).toISOString();
    const later = new Date(2026, 11, 30, 12).toISOString();
    const items: QueueItem[] = [
      makeQueueItem({ id: "later-safe", kind: "quiz", dueAt: later }),
      makeQueueItem({ id: "soon-safe-high", kind: "quiz", dueAt: soon, confidenceScore: 0.9 }),
      makeQueueItem({ id: "soon-safe-low", kind: "quiz", dueAt: soon, confidenceScore: 0.2 }),
      makeQueueItem({ id: "soon-overdue", kind: "quiz", dueAt: soon, decayState: "overdue", confidenceScore: 0.8 }),
      makeQueueItem({ id: "soon-unassisted", kind: "quiz", dueAt: soon, unassistedCheckRequired: true, confidenceScore: 0.4 }),
      makeQueueItem({ id: "no-date", kind: "quiz", dueAt: null }),
    ];
    const out = buildQueue(items, 100, now);
    expect(out.queue.map((i) => i.id)).toEqual([
      "soon-unassisted",
      "soon-overdue",
      "soon-safe-low",
      "soon-safe-high",
      "later-safe",
      "no-date",
    ]);
  });

  it("splits deferredByBudget and emits due_tomorrow_warning only for lower-tier items due in <=24h", () => {
    const exam = makeQueueItem({
      id: "exam",
      kind: "final",
      dueAt: new Date(2027, 0, 10, 12).toISOString(),
      minutes: 50,
    });
    const hwTomorrow = makeQueueItem({
      id: "hw-tomorrow",
      kind: "graded_homework",
      dueAt: new Date(2026, 11, 25, 12).toISOString(), // exact 24h
      minutes: 20,
    });
    const quickProject = makeQueueItem({
      id: "quick-project",
      kind: "project",
      dueAt: new Date(2027, 0, 20, 12).toISOString(),
      minutes: 10,
    });
    const out = buildQueue([hwTomorrow, quickProject, exam], 60, now);
    expect(out.queue.map((i) => i.id)).toEqual(["exam", "quick-project"]);
    expect(out.deferredByBudget.map((i) => i.id)).toEqual(["hw-tomorrow"]);
    expect(out.due_tomorrow_warning).toBe(true);

    // Top-tier item due <=24h does NOT trigger the warning; >24h lower-tier does NOT either.
    const topTomorrow = makeQueueItem({
      id: "top-tomorrow",
      kind: "midterm",
      dueAt: new Date(2026, 11, 25, 8).toISOString(),
      minutes: 30,
    });
    const hwIn25h = makeQueueItem({
      id: "hw-25h",
      kind: "quiz",
      dueAt: new Date(2026, 11, 25, 13).toISOString(),
      minutes: 30,
    });
    expect(buildQueue([topTomorrow, hwIn25h], 60, now).due_tomorrow_warning).toBe(false);
  });
});

describe("materialRole and retrieval fallbacks", () => {
  it("auto-tags materialRole accurately", () => {
    expect(suggestMaterialRole("Midterm 2025")).toBe("past_papers");
    expect(suggestMaterialRole("HW 3")).toBe("worksheets");
    expect(suggestMaterialRole("Slides")).toBe("notes");
    expect(suggestMaterialRole("Rubric")).toBe("rubrics");
    expect(suggestMaterialRole("Final exam syllabus")).toBe("notes");
    expect(suggestMaterialRole("Marking_Scheme")).toBe("rubrics");
  });

  it("falls back past_papers -> worksheets with notice, and worksheets -> notes with notice", () => {
    const worksheet = makeFile({ id: "ws1", materialRole: "worksheets", topicSlug: "derivatives" });
    const notes = makeFile({ id: "n1", materialRole: "notes", topicSlug: "integrals" });
    const rubric = makeFile({ id: "r1", materialRole: "rubrics", topicSlug: "derivatives" });

    const practice = retrieveMaterials([worksheet, rubric], "practice_test", {
      classId: "c1",
      submitted: true,
    });
    expect(practice.usedFallback).toBe(true);
    expect(practice.notice).toBe("No past papers saved, so this uses worksheets.");
    expect(practice.files.map((f) => f.id)).toEqual(["ws1"]);
    expect(practice.rubrics.map((f) => f.id)).toEqual(["r1"]);
    expect(practice.sourceIds).toEqual(["ws1", "r1"]);

    const revision = retrieveMaterials([notes], "revision", {
      classId: "c1",
      topicSlug: "integrals",
    });
    expect(revision.usedFallback).toBe(true);
    expect(revision.notice).toBe("No worksheets saved, so this uses notes.");
    expect(revision.files.map((f) => f.id)).toEqual(["n1"]);

    const empty = retrieveMaterials([], "notes", { classId: "c1" });
    expect(empty.usedFallback).toBe(false);
    expect(empty.notice).toBe("No matching material saved yet.");
  });

  it("interleaves topics for practice_test and hides rubrics until submitted", () => {
    const files = [
      makeFile({ id: "a1", materialRole: "past_papers", topicSlug: "algebra", updatedAt: "2026-12-20T02:00:00Z" }),
      makeFile({ id: "a2", materialRole: "past_papers", topicSlug: "algebra", updatedAt: "2026-12-20T01:00:00Z" }),
      makeFile({ id: "b1", materialRole: "past_papers", topicSlug: "calculus", updatedAt: "2026-12-20T02:00:00Z" }),
      makeFile({ id: "r1", materialRole: "rubrics", topicSlug: "algebra" }),
    ];
    const during = retrieveMaterials(files, "practice_test", { classId: "c1", submitted: false });
    expect(during.files.map((f) => f.id)).toEqual(["a1", "b1", "a2"]);
    expect(during.rubrics).toEqual([]);

    const after = retrieveMaterials(files, "practice_test", { classId: "c1", submitted: true });
    expect(after.rubrics.map((f) => f.id)).toEqual(["r1"]);
  });
});

describe("two-tier deduplication", () => {
  it("skips identical contentHash / externalSourceId and leaves original untouched", async () => {
    const first = await planSave([baseDraft, baseDraft], [], now.toISOString());
    expect(first.counts).toEqual({ addedCount: 1, updatedCount: 0, skippedDuplicates: 1 });
    expect(first.writes).toHaveLength(1);

    const existing = [first.writes[0].entry];
    const repeat = await planSave([baseDraft], existing, now.toISOString());
    expect(repeat.counts).toEqual({ addedCount: 0, updatedCount: 0, skippedDuplicates: 1 });
    expect(repeat.writes).toHaveLength(0);
  });

  it("supersedes different content on the same externalSourceId and preserves manualClassId", async () => {
    const first = await planSave([baseDraft], [], now.toISOString());
    const manuallyMoved: IndexEntry = {
      ...first.writes[0].entry,
      classId: "manual_course",
      manualClassId: "manual_course",
    };

    const next = await planSave(
      [{ ...baseDraft, text: "Solve 1 to 10 (updated)" }],
      [manuallyMoved],
      "2026-12-25T10:00:00Z"
    );
    expect(next.counts).toEqual({ addedCount: 0, updatedCount: 1, skippedDuplicates: 0 });
    expect(next.writes[0].previous).toEqual(manuallyMoved);
    expect(next.writes[0].entry.fileId).toBe(manuallyMoved.fileId);
    expect(next.writes[0].entry.classId).toBe("manual_course");
    expect(next.writes[0].entry.manualClassId).toBe("manual_course");
  });

  it("does not dedup identical short text across two distinct externalSourceIds, but dedups without externalSourceId", async () => {
    const a: VaultDraft = { ...baseDraft, externalSourceId: "gc_a" };
    const b: VaultDraft = { ...baseDraft, externalSourceId: "gc_b" };
    const distinct = await planSave([a, b], [], now.toISOString());
    expect(distinct.counts).toEqual({ addedCount: 2, updatedCount: 0, skippedDuplicates: 0 });

    const manual: VaultDraft = { ...baseDraft, externalSourceId: null };
    const noSourceDup = await planSave([manual], distinct.writes.map((w) => w.entry), now.toISOString());
    expect(noSourceDup.counts.skippedDuplicates).toBe(1);
  });
});

describe("visual stripping and text normalization", () => {
  it("strips markdown images, img tags, data URIs, and raw base64 blobs while preserving visualRefs", () => {
    const hugeBase64 = "A".repeat(600);
    const page1 = `Figure 1: Mitosis phases\n![mitosis](data:image/png;base64,iVBORw0KGgoAAAANS)\nText stays.`;
    const page2 = `<img src="chart.png" alt="Growth chart" />\n[diagram: supply curve]\n${hugeBase64}`;
    const out = stripVisuals([page1, page2], "bio-slides.pdf");

    expect(out.text).not.toContain("data:image");
    expect(out.text).not.toContain("base64");
    expect(out.text).not.toContain("<img");
    expect(out.text).not.toContain(hugeBase64);
    expect(out.text).toContain("Text stays.");
    expect(out.truncated).toBe(false);
    expect(out.visualRefs).toEqual([
      { id: "v1", pageNumber: 1, captionOrLabel: "Figure 1: Mitosis phases", sourceHint: "bio-slides.pdf" },
      { id: "v2", pageNumber: 1, captionOrLabel: "mitosis", sourceHint: "bio-slides.pdf" },
      { id: "v3", pageNumber: 2, captionOrLabel: "Unlabelled image", sourceHint: "bio-slides.pdf" },
      { id: "v4", pageNumber: 2, captionOrLabel: "Unlabelled image", sourceHint: "bio-slides.pdf" },
      { id: "v5", pageNumber: 2, captionOrLabel: "Unlabelled image", sourceHint: "bio-slides.pdf" },
    ]);
  });

  it("truncates text above MAX_TEXT_CHARS and caps visualRefs at 100", () => {
    const many = Array.from({ length: 105 }, (_, i) => `Figure ${i + 1}: item`).join("\n");
    const longText = `${many}\n${"word ".repeat(15_000)}`;
    const out = stripVisuals([longText], "big.pdf");
    expect(out.truncated).toBe(true);
    expect(out.text.length).toBe(MAX_TEXT_CHARS);
    expect(out.visualRefs).toHaveLength(100);
  });

  it("normalizes slugs and chains merged aliases", () => {
    expect(toSlug(" Orgo ")).toBe("organic-chemistry");
    expect(toSlug("   ")).toBe("general");
    expect(toSlug("Équations Différentielles")).toBe("equations-differentielles");

    const merged = mergeAliases(DEFAULT_ALIASES, {
      "lin-alg": "Linear Algebra",
      la: "lin-alg",
      self: "self",
    });
    expect(toSlug("LA", merged)).toBe("linear-algebra");
    expect(toSlug("lin-alg", merged)).toBe("linear-algebra");
    expect(toSlug("self", merged)).toBe("self");
  });
});

describe("edge cases: backlog cap, resilient dates, matcher, announcements", () => {
  it("computes backlog soft/hard caps and stale >7d needsReviewIds only for unassigned", () => {
    const entries: IndexEntry[] = [
      ...Array.from({ length: SOFT_CAP }, (_, i): IndexEntry => ({
        fileId: `u_${i}`,
        classId: UNASSIGNED,
        topicSlug: "general",
        contentHash: `h_${i}`,
        externalSourceId: null,
        manualClassId: null,
        createdAt: i === 0 ? "2026-12-10T00:00:00Z" : "2026-12-22T00:00:00Z",
      })),
      {
        fileId: "named_old",
        classId: "c1",
        topicSlug: "calc",
        contentHash: "h_named",
        externalSourceId: null,
        manualClassId: null,
        createdAt: "2026-11-01T00:00:00Z",
      },
    ];
    const soft = checkBacklog(entries, now);
    expect(soft.count).toBe(SOFT_CAP);
    expect(soft.warn).toBe(true);
    expect(soft.roomLeft).toBe(HARD_CAP - SOFT_CAP);
    expect(soft.needsReviewIds).toEqual(["u_0"]);
  });

  it("parses messy dates and falls back to needs_review when ambiguous or missing", () => {
    expect(extractSchedule("📢 Midterm on May 19 ,2027 from 08:00 am till 9:15 am", now)).toEqual({
      date: "2027-05-19",
      startTime: "08:00",
      endTime: "09:15",
      status: "parsed",
    });
    expect(extractSchedule("Exam on 19 May 2027 at 14:30", now)).toEqual({
      date: "2027-05-19",
      startTime: "14:30",
      endTime: null,
      status: "parsed",
    });
    expect(extractSchedule("03/04/2027", now).status).toBe("needs_review");
    expect(extractSchedule("May 19", now)).toEqual({
      date: "2027-05-19",
      startTime: null,
      endTime: null,
      status: "needs_review",
    });
    expect(extractSchedule("sometime soon", now)).toEqual({
      date: null,
      startTime: null,
      endTime: null,
      status: "needs_review",
    });
  });

  it("strips leading emojis from announcement titles and paginates/handles missing scope", async () => {
    expect(cleanTitle("📢🚨!! Midterm 2 — May 19 ,2027\nBring calculator")).toBe("Midterm 2 — May 19 ,2027");
    expect(isRelevant("Bring a ruler tomorrow")).toBe(false);
    expect(isRelevant("Study guide for Quiz 2")).toBe(true);

    let page = 0;
    const paginatedFetch: typeof fetch = async () => {
      page++;
      if (page === 1) {
        return new Response(
          JSON.stringify({
            announcements: [
              { id: "1", text: "📢 Midterm on May 19 ,2027", updateTime: "2026-12-20T00:00:00Z" },
              { id: "skip", text: "No class picnic", updateTime: "2026-12-21T00:00:00Z" },
            ],
            nextPageToken: "p2",
          })
        );
      }
      return new Response(
        JSON.stringify({
          announcements: [{ id: "2", text: "Rubric posted", updateTime: "2026-12-19T00:00:00Z" }],
        })
      );
    };
    const ok = await fetchAnnouncements("course_1", "tok", paginatedFetch);
    expect(ok.status).toBe("ok");
    expect(ok.items.map((i) => i.id)).toEqual(["2", "1"]);

    const denied: typeof fetch = async () => new Response("", { status: 403 });
    expect((await fetchAnnouncements("course_1", "tok", denied)).status).toBe("scope_missing");
  });

  it("matches classes by course id, title/body aliases, and flags ambiguity", () => {
    const classes = [
      { id: "a", name: "Calculus", aliases: ["Calc"], topics: ["Integrals"] },
      { id: "b", name: "Physics", aliases: [], topics: ["Kinematics"] },
    ];
    const single = matchClass({ title: "Calc integrals", text: "" }, classes);
    expect(single.ambiguous).toBe(false);
    expect(single.candidates[0]).toMatchObject({ classId: "a", topicSlug: "integrals" });

    const both = matchClass({ title: "Calc and Physics", text: "" }, classes);
    expect(both.ambiguous).toBe(true);
  });
});
