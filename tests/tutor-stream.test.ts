import { GoogleGenerativeAI } from "@google/generative-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/chat/route";
import { isTimeout } from "@/lib/geminiError";
import { openStream } from "@/lib/geminiStream";
import { readTutorStream, visibleSoFar } from "@/lib/tutorStream";

// Sign-in and limits have their own tests in api-auth.test.ts.
vi.mock("@/lib/apiAuth", () => ({ requireUser: async () => ({ uid: "u", token: "t", projectId: "p" }) }));
vi.mock("@/lib/rateLimit", () => ({ takeRateLimit: async () => {} }));

const chunk = (text: string) =>
  `data: ${JSON.stringify({ candidates: [{ index: 0, content: { role: "model", parts: [{ text }] } }] })}\r\n\r\n`;
const google = (...texts: string[]) => new Response(texts.map(chunk).join(""));
const ask = () =>
  POST(
    new Request("http://app/api/chat", {
      method: "POST",
      headers: { "x-gemini-key": "k".repeat(30) },
      body: JSON.stringify({ userMessage: "hi", currentLevel: 1, currentStreak: 0 }),
    })
  );

afterEach(() => vi.unstubAllGlobals());

describe("streamed tutor replies", () => {
  it("never shows grading tags, even half written ones", () => {
    expect(visibleSoFar("Well done. [GRA")).toBe("Well done.");
    expect(visibleSoFar("Well done. [GRADE: corr")).toBe("Well done.");
    expect(visibleSoFar('No. [WEAKNESS_LOG: concept="a [b]" | mist')).toBe("No.");
    expect(visibleSoFar("The interval [0, 1] is closed.")).toBe("The interval [0, 1] is closed.");
  });

  it("preserves grading examples inside fenced code while hiding real tutor metadata", () => {
    const markdown = [
      "Here is the marker syntax:",
      "```text",
      "[GRADE: correct]",
      "[YELLOW CARD — example only]",
      '[WEAKNESS_LOG: concept="Fake" | mistake="Example" | hook="Example"]',
      "```",
      "A second example:",
      "~~~txt",
      "[GRADE: wrong]",
      "~~~",
      "The actual answer is correct.",
      "[GRADE: correct]",
    ].join("\\n");

    const visible = visibleSoFar(markdown);
    expect(visible).toContain("[GRADE: correct]");
    expect(visible).toContain("[YELLOW CARD — example only]");
    expect(visible).toContain('[WEAKNESS_LOG: concept="Fake"');
    expect(visible).toContain("[GRADE: wrong]");
    expect(visible).toContain("The actual answer is correct.");
    expect(visible).not.toContain("The actual answer is correct.\\n[GRADE: correct]");
  });

  it("shows text as it arrives and grades the whole reply", async () => {
    vi.stubGlobal("fetch", async () => google("Right.\n", "[GRADE: correct]"));
    const seen: string[] = [];
    const parsed = await readTutorStream(await ask(), (text) => seen.push(text));
    expect(seen.at(-1)).toBe("Right.");
    expect(parsed.streak).toBe(1);
    expect(parsed.cleanText).toContain("Right.");
  });

  it("switches to the lighter model when the main one is over its limit", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      return urls.length === 1 ? new Response("{}", { status: 429 }) : google("Hello");
    });
    const parsed = await readTutorStream(await ask(), () => {});
    expect(parsed.cleanText).toContain("Hello");
    expect(urls[1]).toContain("flash-lite");
  });

  it("gives up on a model that sends no words", async () => {
    vi.stubGlobal("fetch", async (_url: string, init: { signal: AbortSignal }) =>
      new Response(
        new ReadableStream({
          start(c) {
            init.signal.addEventListener("abort", () => c.error(init.signal.reason));
          },
        })
      )
    );
    const model = new GoogleGenerativeAI("k".repeat(30)).getGenerativeModel({ model: "m" });
    const err: unknown = await openStream(
      (options) => model.generateContentStream("hi", options),
      20,
      Date.now() + 1000
    ).catch((e: unknown) => e);
    expect(isTimeout(err)).toBe(true);
  });
});
