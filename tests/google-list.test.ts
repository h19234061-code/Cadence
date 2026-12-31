import { afterEach, describe, expect, it, vi } from "vitest";
import { googleList } from "@/lib/googleSync";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("googleList pagination", () => {
  it("returns all pages in order when the list completes", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify(
        calls === 1
          ? { items: ["first"], nextPageToken: "next page" }
          : { items: ["second"] }
      ));
    }));

    await expect(googleList<string>("https://example.test/items", "items", "token")).resolves.toEqual({
      items: ["first", "second"],
      ok: true,
    });
    expect(calls).toBe(2);
  });

  it("marks the result incomplete when the 20-page safety cap is reached", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify({ items: [calls], nextPageToken: `page-${calls}` }));
    }));

    const result = await googleList<number>("https://example.test/items", "items", "token");
    expect(calls).toBe(20);
    expect(result.items).toHaveLength(20);
    expect(result.ok).toBe(false);
  });

  it("marks malformed page data as incomplete instead of spreading it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ items: "not-an-array" }))
    ));

    await expect(googleList<string>("https://example.test/items", "items", "token")).resolves.toEqual({
      items: [],
      ok: false,
    });
  });

  it("marks a missing list field as incomplete instead of treating it as an empty list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ nextPageToken: "" }))));

    await expect(googleList<string>("https://example.test/items", "items", "token")).resolves.toEqual({
      items: [],
      ok: false,
    });
  });

  it("marks invalid JSON as incomplete instead of throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{not-json")));

    await expect(googleList<string>("https://example.test/items", "items", "token")).resolves.toEqual({
      items: [],
      ok: false,
    });
  });

  it("marks a malformed next-page token as incomplete", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      items: ["first"],
      nextPageToken: 42,
    }))));

    await expect(googleList<string>("https://example.test/items", "items", "token")).resolves.toEqual({
      items: ["first"],
      ok: false,
    });
  });

  it("preserves partial results but marks the list incomplete after a page error", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? new Response(JSON.stringify({ items: ["first"], nextPageToken: "next" }))
        : new Response("unavailable", { status: 503 });
    }));

    await expect(googleList<string>("https://example.test/items", "items", "token")).resolves.toEqual({
      items: ["first"],
      ok: false,
    });
  });
});
