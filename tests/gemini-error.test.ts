import { describe, expect, it, vi } from "vitest";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { describeGeminiError, isOverloaded, isTimeout } from "@/lib/geminiError";

const failure = (status: number) => new Error(`[GoogleGenerativeAI Error]: [${status} Failed] detail`);

describe("Gemini errors", () => {
  it("tries the other model for overloads and limits, not bad requests", () => {
    expect(isOverloaded(failure(503))).toBe(true);
    expect(isOverloaded(failure(500))).toBe(true);
    expect(isOverloaded(failure(429))).toBe(true);
    expect(isOverloaded(failure(400))).toBe(false);
  });

  it("names the status without passing on Google's text", () => {
    expect(describeGeminiError(failure(404)).error).toContain("Google error 404");
    expect(describeGeminiError(failure(404)).error).not.toContain("detail");
    expect(describeGeminiError(failure(429)).code).toBe("RATE_LIMITED");
  });

  it("recognises the SDK giving up on a silent model", async () => {
    vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) =>
      new Promise((_done, fail) => init.signal.addEventListener("abort", () => fail(init.signal.reason)))
    );
    const model = new GoogleGenerativeAI("k".repeat(30)).getGenerativeModel({ model: "m" });
    const err: unknown = await model.startChat().sendMessage("hi", { timeout: 20 }).catch((e: unknown) => e);
    vi.unstubAllGlobals();
    expect(isTimeout(err)).toBe(true);
    expect(describeGeminiError(err).error).toContain("took too long");
  });
});
