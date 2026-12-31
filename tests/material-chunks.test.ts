import { describe, expect, it } from "vitest";
import { base64ByteLength, joinMaterialChunks } from "@/lib/materials";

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

describe("base64ByteLength", () => {
  it("returns exact byte counts for valid Base64 with each padding length", () => {
    expect(base64ByteLength("YQ==")).toBe(1);
    expect(base64ByteLength("YWI=")).toBe(2);
    expect(base64ByteLength("YWJj")).toBe(3);
    expect(base64ByteLength("")).toBeNull();
  });

  it("rejects malformed alphabet, padding and incomplete groups", () => {
    for (const value of ["YQ=", "YQ===", "Y Q==", "YQ==\n", "!!!!", "YWJj====", "abc"]) {
      expect(base64ByteLength(value)).toBeNull();
    }
  });
});
