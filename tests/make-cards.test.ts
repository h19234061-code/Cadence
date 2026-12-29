import { afterEach, describe, expect, it, vi } from "vitest";
import { guideTopics } from "@/lib/guideTopics";
import { cardStart, inText, makeFileCards, PART } from "@/lib/makeCards";
import { isWorksheet } from "@/lib/session";
import { readWithAi } from "@/lib/sortWithAi";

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

  it("only accepts topics that exist, and keeps files that fit none out of the test", async () => {
    const matches = [
      { id: "a", topic: 1, worksheet: true },
      { id: "b", topic: -1, worksheet: false },
      { id: "c", topic: 9, worksheet: false },
      { id: "zz", topic: 0, worksheet: true },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ matches }))));
    const files = ["a", "b", "c"].map((id) => ({ id, title: id, text: "t" }));
    expect(await readWithAi("key", [{ id: "t0", name: "A" }, { id: "t1", name: "B" }], files)).toEqual({
      a: { topic: "t1", sheet: true },
      b: { topic: "", sheet: false },
    });
  });
});

describe("works for any subject", () => {
  it("reads topics headed other ways", () => {
    expect(guideTopics("Module 1: Cells\nChapitre 2 : La Révolution")).toEqual(["Module 1: Cells", "Chapitre 2: La Révolution"]);
  });

  it("drops a copied question that isn't in the worksheet", () => {
    const sheet = "1. Solve 2x + 3 = 7 for x.\nAnswer: 2";
    expect(inText("Solve 2x + 3 = 7 for x", sheet)).toBe(true);
    expect(inText("What is the slope of a parallel line?", sheet)).toBe(false);
  });

  it("lets your own switch decide what is a worksheet", () => {
    expect(isWorksheet({ title: "Algebra worksheet", sheet: false })).toBe(false);
    expect(isWorksheet({ title: "Page 4", sheet: true })).toBe(true);
  });
});
