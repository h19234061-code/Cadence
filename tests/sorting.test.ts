import { describe, expect, it } from "vitest";
import { titleSheet } from "@/lib/session";
import { needsCheck, sortFiles, verdictVersion, withMaterial, withSheet, type TestPlan } from "@/lib/testPlan";

const topics = [
  { id: "t0", name: "Topic 2: Naming Compounds" },
  { id: "t1", name: "Topic 3: Petroleum in Our Life" },
];
const file = (title: string, text = "") => ({ id: "f", title, text, contentHash: "h" });
const rejected = (guided?: boolean): TestPlan => ({
  topics,
  placed: {},
  carded: {},
  ai: { f: { topic: "", sheet: true, v: verdictVersion({ contentHash: "h" }, topics), guided } },
});

describe("sorting files", () => {
  it("lets a topic number in the name beat the AI", () => {
    expect(sortFiles([file("Topic_3 notes.pptx")], rejected()).get("f")).toBe("t1");
  });
  it("doesn't let the AI throw out a file whose words match", () => {
    expect(sortFiles([file("Petroleum.pdf")], rejected()).get("f")).toBe("t1");
  });
  it("keeps your own choice", () => {
    expect(sortFiles([file("Topic 3.pdf")], { ...rejected(), placed: { f: "" } }).get("f")).toBe("");
  });
  it("trusts a clear file name over the AI for worksheet or notes", () => {
    expect(withSheet(file("Alkanes.pptx"), rejected()).sheet).toBe(false);
    expect(withSheet(file("Lesson 2 worksheet.pdf"), rejected()).sheet).toBe(true);
    expect(titleSheet("Alkanes.pdf")).toBeUndefined();
  });
  it("asks once more about old rejections only", () => {
    expect(needsCheck(file("x"), rejected())).toBe(true);
    expect(needsCheck(file("x"), rejected(true))).toBe(false);
  });
  it("skips topics with no files when choosing what to study", () => {
    expect(withMaterial(topics, new Map([["f", "t1"]])).map((t) => t.id)).toEqual(["t1"]);
    expect(withMaterial(topics, new Map()).length).toBe(2);
  });
});
