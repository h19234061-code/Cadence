import { afterEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ currentUser: null as null | { getIdToken: () => Promise<string> } }));
vi.mock("@/lib/firebase", () => ({ auth: session }));

import { aiFetch } from "@/lib/apiClient";

const send = async () => {
  const fetched = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetched);
  await aiFetch("/api/cards", { method: "POST", headers: { "x-gemini-key": "k" }, body: "{}" });
  return (fetched.mock.calls[0] as unknown as [string, { headers: Record<string, string> }])[1].headers;
};

afterEach(() => vi.unstubAllGlobals());

describe("aiFetch", () => {
  it("adds the signed-in student's token and keeps their Gemini key", async () => {
    session.currentUser = { getIdToken: async () => "the-token" };
    expect(await send()).toEqual({ "x-gemini-key": "k", Authorization: "Bearer the-token" });
  });

  it("sends no token when signed out or when it can't be renewed", async () => {
    for (const user of [null, { getIdToken: async () => Promise.reject(new Error("offline")) }]) {
      session.currentUser = user;
      expect(await send()).toEqual({ "x-gemini-key": "k" });
    }
  });
});
