// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { clearGeminiKey, readGeminiKey, saveGeminiKey } from "@/lib/geminiKey";

const NAME = "cadence_gemini_key";
const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};
beforeEach(() => {
  // Node 25 has storage globals of its own that hide the browser ones.
  for (const name of ["localStorage", "sessionStorage"]) {
    Object.defineProperty(window, name, { configurable: true, value: memory() });
  }
});

describe("Gemini key storage", () => {
  it("saves to the tab only", () => {
    saveGeminiKey("  new-key ");
    expect(window.sessionStorage.getItem(NAME)).toBe("new-key");
    expect(window.localStorage.getItem(NAME)).toBeNull();
  });

  it("moves a key saved by an earlier version, once", () => {
    window.localStorage.setItem(NAME, "old-key");
    expect(readGeminiKey()).toBe("old-key");
    expect(window.localStorage.getItem(NAME)).toBeNull();
    expect(readGeminiKey()).toBe("old-key");
  });

  it("keeps the old copy, and still works, if the tab can't store it", () => {
    window.localStorage.setItem(NAME, "old-key");
    window.sessionStorage.setItem = () => {
      throw new Error("full");
    };
    expect(readGeminiKey()).toBe("old-key");
    expect(window.localStorage.getItem(NAME)).toBe("old-key");
  });

  it("replaces and removes both kinds of copy", () => {
    window.localStorage.setItem(NAME, "old-key");
    saveGeminiKey("second");
    expect(readGeminiKey()).toBe("second");
    window.localStorage.setItem(NAME, "old-key");
    clearGeminiKey();
    expect(readGeminiKey()).toBe("");
  });
});
