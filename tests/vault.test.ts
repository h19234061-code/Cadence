import { describe, expect, it } from "vitest";
import { fetchAnnouncements, cleanTitle } from "@/features/vault/announcements";
import { checkBacklog } from "@/features/vault/backlog";
import { extractSchedule } from "@/features/vault/dates";
import { planSave } from "@/features/vault/dedup";
import { matchClass } from "@/features/vault/matcher";
import { buildQueue, type QueueItem } from "@/features/vault/priority";
import { retrieveMaterials } from "@/features/vault/retrieval";
import { suggestMaterialRole } from "@/features/vault/roles";
import { mergeAliases, stripVisuals, toSlug, DEFAULT_ALIASES } from "@/features/vault/text";
import type { IndexEntry, VaultDraft, VaultFile } from "@/features/vault/types";

const now = new Date(2026, 11, 24, 12);
const draft: VaultDraft = {
  title: "HW", text: "Solve 1 to 5", classId: "c1", topic: "Calc", sourceType: "notes",
  materialRole: "worksheets", visualRefs: [], schedule: null, scope: "", externalSourceId: "gc_1",
};

describe("vault", () => {
  it("suggests roles", () => {
    expect(["Midterm 2025", "HW 3", "Slides/Syllabus", "Marking_Scheme"].map(suggestMaterialRole))
      .toEqual(["past_papers", "worksheets", "notes", "rubrics"]);
  });

  it("normalizes slugs and aliases", () => {
    expect(toSlug(" Orgo ")).toBe("organic-chemistry");
    expect(toSlug("LA", mergeAliases(DEFAULT_ALIASES, { la: "Linear Algebra" }))).toBe("linear-algebra");
  });

  it("strips images", () => {
    const out = stripVisuals(["Figure 1: cell\n![x](data:image/png;base64,AAAA)"], "a.pdf");
    expect(out.text).not.toContain("base64");
    expect(out.visualRefs).toHaveLength(2);
  });

  it("parses messy dates", () => {
    expect(extractSchedule("May 19 ,2027 from 08:00 am till 9:15 am", now))
      .toEqual({ date: "2027-05-19", startTime: "08:00", endTime: "09:15", status: "parsed" });
    expect(extractSchedule("sometime soon", now).status).toBe("needs_review");
    expect(extractSchedule("03/04/2027", now).status).toBe("needs_review");
  });

  it("dedups, updates and keeps a manual move", async () => {
    const first = await planSave([draft, draft], [], now.toISOString());
    expect(first.counts).toEqual({ addedCount: 1, updatedCount: 0, skippedDuplicates: 1 });
    const moved: IndexEntry = { ...first.writes[0].entry, classId: "mine", manualClassId: "mine" };
    const next = await planSave([{ ...draft, text: "Solve 1 to 9" }], [moved], now.toISOString());
    expect(next.counts.updatedCount).toBe(1);
    expect(next.writes[0].entry.classId).toBe("mine");
  });

  it("flags ambiguous matches", () => {
    const make = (id: string, name: string) => ({ id, name, aliases: [], topics: [] });
    const classes = [make("a", "Calculus"), make("b", "Physics")];
    expect(matchClass({ title: "Calc quiz", text: "" }, classes).candidates[0].classId).toBe("a");
    expect(matchClass({ title: "Calc and physics", text: "" }, classes).ambiguous).toBe(true);
  });

  it("falls back to worksheets for practice tests", () => {
    const file: VaultFile = {
      ...draft, id: "f1", classId: "c1", topicSlug: "calculus", contentHash: "h", truncated: false,
      decayState: "fresh", difficultyTier: "foundational", createdAt: "", updatedAt: "",
    };
    const out = retrieveMaterials([file], "practice_test", { classId: "c1" });
    expect(out.usedFallback).toBe(true);
    expect(out.sourceIds).toEqual(["f1"]);
  });

  it("caps only the unassigned backlog", () => {
    const entries = Array.from({ length: 16 }, (_, i): IndexEntry => ({
      fileId: `${i}`, classId: "unassigned", topicSlug: "general", contentHash: `${i}`,
      externalSourceId: null, manualClassId: null, createdAt: "2026-12-01T00:00:00Z",
    }));
    const out = checkBacklog(entries, now);
    expect([out.warn, out.roomLeft, out.needsReviewIds.length]).toEqual([true, 0, 16]);
  });

  it("orders by tier, defers by budget and warns", () => {
    const base: QueueItem = {
      id: "exam", kind: "final", dueAt: new Date(2027, 0, 10).toISOString(),
      unassistedCheckRequired: false, decayState: "fresh", confidenceScore: 0.5, minutes: 60,
    };
    const hw: QueueItem = { ...base, id: "hw", kind: "graded_homework", dueAt: new Date(2026, 11, 25, 8).toISOString() };
    const out = buildQueue([hw, base], 60, now);
    expect(out.queue.map((i) => i.id)).toEqual(["exam"]);
    expect(out.deferredByBudget.map((i) => i.id)).toEqual(["hw"]);
    expect(out.due_tomorrow_warning).toBe(true);
  });

  it("paginates announcements and survives a missing scope", async () => {
    let call = 0;
    const pages: typeof fetch = async () =>
      new Response(JSON.stringify({
        announcements: [{ id: `${call}`, text: "📢 Midterm guide" }],
        nextPageToken: call++ === 0 ? "n" : undefined,
      }));
    expect((await fetchAnnouncements("c", "t", pages)).items).toHaveLength(2);
    const denied: typeof fetch = async () => new Response("", { status: 403 });
    expect((await fetchAnnouncements("c", "t", denied)).status).toBe("scope_missing");
    expect(cleanTitle("📢!! Final exam")).toBe("Final exam");
  });
});
