import { describe, expect, it } from "vitest";
import { joinMaterialChunks } from "@/lib/materials";

describe("joinMaterialChunks", () => {
  it("joins complete chunks in their expected order, not query order", () => {
    expect(joinMaterialChunks([
      { id: "001", index: 1, data: "second" },
      { id: "000", index: 0, data: "first" },
    ], 2)).toBe("firstsecond");
  });

  it("rejects a missing chunk even when the stored count is otherwise plausible", () => {
    expect(() => joinMaterialChunks([
      { id: "000", index: 0, data: "first" },
      { id: "002", index: 2, data: "third" },
    ], 2)).toThrow("file looks incomplete");
  });

  it("rejects duplicate or unexpected chunk IDs", () => {
    expect(() => joinMaterialChunks([
      { id: "000", index: 0, data: "first" },
      { id: "000", index: 1, data: "second" },
    ], 2)).toThrow("file looks incomplete");
  });

  it("rejects mismatched indexes, empty chunks and non-string data", () => {
    expect(() => joinMaterialChunks([{ id: "000", index: 1, data: "x" }], 1)).toThrow("file looks incomplete");
    expect(() => joinMaterialChunks([{ id: "000", index: 0, data: "" }], 1)).toThrow("file looks incomplete");
    expect(() => joinMaterialChunks([{ id: "000", index: 0, data: 123 }], 1)).toThrow("file looks incomplete");
  });

  it("rejects invalid expected chunk counts", () => {
    expect(() => joinMaterialChunks([], 0)).toThrow("file looks incomplete");
    expect(() => joinMaterialChunks([], 1.5)).toThrow("file looks incomplete");
  });
});
