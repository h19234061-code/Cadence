import { afterEach, describe, expect, it, vi } from "vitest";
import { cardStart, makeFileCards, PART } from "@/lib/makeCards";
import { isWorksheet } from "@/lib/session";
import { sortWithAi } from "@/lib/sortWithAi";

afterEach(() => vi.unstubAllGlobals());

describe("making cards from a file", () => {
  it("carries on from the part that failed", async () => {
    const file = { text: "x".repeat(PART + 10), contentHash: "h" };
    let progress: string | undefined;
    const remember = async (p: string) => void (progress = p);
    const failSecond = vi.fn(async (text: string) => {
      if (text.length === 10) throw new Error("no signal");
    });
    await expect(makeFileCards(file, 0, failSecond, remember)).rejects.toThrow();
    expect(cardStart(progress, "h", true)).toBe(PART);
    await makeFileCards(file, PART, async () => {}, remember);
    expect(cardStart(progress, "h", true)).toBeNull();
  });

  it("treats marked answers as a worksheet, but not a definition", () => {
    expect(isWorksheet({ title: "Topic 2", text: "Name NaCl\nAnswer: x\nName KBr\nAnswer: y" })).toBe(true);
    expect(isWorksheet({ title: "Solutions", text: "Solution: a mixture" })).toBe(false);
  });

  it("only places files in topics that exist", async () => {
    const matches = [{ id: "a", topics: [1] }, { id: "b", topics: [9] }, { id: "zz", topics: [0] }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ matches }))));
    const files = ["a", "b"].map((id) => ({ id, title: id, text: "t" }));
    expect(await sortWithAi("key", [{ id: "t0", name: "A" }, { id: "t1", name: "B" }], files)).toEqual({ a: "t1" });
  });
});
