import { describe, expect, it } from "vitest";
import { describeGeminiError, isOverloaded } from "@/lib/geminiError";

const failure = (status: number) => new Error(`[GoogleGenerativeAI Error]: [${status} Failed] detail`);

describe("Gemini errors", () => {
  it("retries only Google's own failures", () => {
    expect(isOverloaded(failure(503))).toBe(true);
    expect(isOverloaded(failure(500))).toBe(true);
    expect(isOverloaded(failure(429))).toBe(false);
  });

  it("names the status without passing on Google's text", () => {
    expect(describeGeminiError(failure(404)).error).toContain("Google error 404");
    expect(describeGeminiError(failure(404)).error).not.toContain("detail");
    expect(describeGeminiError(failure(429)).code).toBe("RATE_LIMITED");
  });
});
