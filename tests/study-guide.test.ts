import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/firebase", () => ({ db: null }));
import { driveFilesOf } from "@/lib/studyGuideMatch";

describe("driveFilesOf", () => {
  it("lists each attached Drive file once and ignores links", () => {
    const file = { driveFile: { driveFile: { id: "f1", title: "Limits.pdf" } } };
    expect(driveFilesOf([{ id: "p1", materials: [file, {}] }, { id: "p2", materials: [file] }])).toEqual([
      { id: "f1", title: "Limits.pdf", postId: "p1" },
    ]);
  });
});
