import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowedEmails } from "@/lib/apiAuth";
import { RATE_LIMITS } from "@/lib/rateLimit";
import { fakeGoogle, idToken } from "./fakeGoogle";

const gemini = vi.hoisted(() => ({ calls: vi.fn() }));
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      const answer = async () => {
        gemini.calls();
        return { response: { text: () => '{"cards":[],"topics":[],"questions":[{"question":"q","answer":"a"}]}' } };
      };
      const stream = async () => {
        gemini.calls();
        return { response: Promise.resolve(), stream: (async function* () { yield { text: () => "Hi" }; })() };
      };
      return { generateContent: answer, generateContentStream: stream };
    }
  },
}));

import { POST as access } from "@/app/api/access/route";
import { POST as cards } from "@/app/api/cards/route";
import { POST as chat } from "@/app/api/chat/route";
import { POST as guide } from "@/app/api/study-guide/route";
import { POST as drill } from "@/app/api/vault/drill/route";

const KEY = "students-own-gemini-key-000";
const routes = [
  ["cards", cards, { action: "explain", question: "q", answer: "a" }],
  ["chat", chat, { userMessage: "hi" }],
  ["study-guide", guide, { guide: { text: "Topic 2" } }],
  ["drill", drill, { material: "notes" }],
] as const;

const request = (body: unknown, authorization?: string, key = KEY) =>
  new Request("http://app/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-gemini-key": key, ...(authorization ? { authorization } : {}) },
    body: JSON.stringify(body),
  });
const as = (claims: Record<string, unknown> = {}) => `Bearer ${idToken(claims)}`;
const marking = { action: "explain", question: "q", answer: "a" };
const making = { action: "make", text: "notes" };

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  gemini.calls.mockReset();
});

describe.each(routes)("/api %s sign-in", (_name, route, body) => {
  const refused = async (authorization: string | undefined, status: number) => {
    const res = await route(request(body, authorization));
    expect(res.status).toBe(status);
    expect(gemini.calls).not.toHaveBeenCalled();
    expect(google.counters.size).toBe(0);
    return (await res.json()) as { error: string; code: string };
  };
  const now = () => Math.floor(Date.now() / 1000);

  it("answers a signed-in, invited student", async () => {
    const res = await route(request(body, as()));
    expect(res.status).toBe(200);
    await res.text();
    expect(gemini.calls).toHaveBeenCalled();
  });

  it("refuses a missing, malformed or forged token with 401", async () => {
    for (const header of [
      undefined, "", "Bearer", "Bearer abc", "Basic abc", "Bearer a.b.c",
      `Bearer ${idToken({}, { wrongKey: true })}`,
      `Bearer ${idToken({}, { alg: "none" })}`,
      `Bearer ${idToken({}, { kid: "unknown" })}`,
      `Bearer ${idToken().split(".").slice(0, 2).join(".")}.`,
    ]) {
      expect((await refused(header, 401)).code).toBe("AUTH");
    }
  });

  it("refuses an expired token, or one for another project, with 401", async () => {
    for (const claims of [
      { exp: now() - 1 }, { iat: now() + 600 }, { auth_time: now() + 600 }, { aud: "other" },
      { iss: "https://securetoken.google.com/other" }, { sub: "" }, { sub: "a/b" },
    ]) {
      await refused(as(claims), 401);
    }
  });

  it("refuses an uninvited or unverified address with 403", async () => {
    for (const claims of [{ email: "eve@example.com" }, { email_verified: false }, { email: undefined }]) {
      expect((await refused(as(claims), 403)).code).toBe("NOT_INVITED");
    }
  });

  it("is closed to everyone when the invitation list is missing or broken", async () => {
    for (const list of ["", "  ,  ", "*", "example.com", "alice@example.com, oops", '"alice@example.com"']) {
      vi.stubEnv("ALLOWED_EMAILS", list);
      for (const mode of ["production", "development"]) {
        vi.stubEnv("NODE_ENV", mode);
        expect((await refused(as(), 503)).code).toBe("NOT_CONFIGURED");
      }
    }
  });
});

describe("invitations", () => {
  it("ignores capitals and spaces, and reads commas, semicolons or lines", () => {
    expect(allowedEmails(" Alice@Example.COM;\nbob@example.com ")).toEqual(new Set(["alice@example.com", "bob@example.com"]));
  });

  it("matches the token's address whatever its capitals", async () => {
    expect((await cards(request(marking, as({ email: "ALICE@Example.com" })))).status).toBe(200);
  });

  it("applies a removal to a token that is still valid", async () => {
    const token = as();
    expect((await cards(request(marking, token))).status).toBe(200);
    vi.stubEnv("ALLOWED_EMAILS", "bob@example.com");
    expect((await cards(request(marking, token))).status).toBe(403);
  });

  it("revokes every protected API route when the live invite is removed", async () => {
    const token = as();
    expect((await cards(request(marking, token))).status).toBe(200);
    google.invites.delete("alice@example.com");
    gemini.calls.mockClear();
    const response = await cards(request(marking, token));
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("NOT_INVITED");
    expect(gemini.calls).not.toHaveBeenCalled();
  });

  it("revokes every protected API route immediately when an account tombstone exists", async () => {
    const token = as();
    expect((await cards(request(marking, token))).status).toBe(200);
    google.revokedUsers.add("alice");
    gemini.calls.mockClear();
    const response = await cards(request(marking, token));
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("ACCOUNT_REVOKED");
    expect(gemini.calls).not.toHaveBeenCalled();
  });

  it.each([[403, "NOT_CONFIGURED"], [500, "AUTH_UNAVAILABLE"]])(
    "fails closed when the account revocation check returns %s",
    async (status, code) => {
      google.revocationStatus = status;
      const response = await cards(request(marking, as()));
      expect(response.status).toBe(503);
      const data = await response.json();
      expect(data.code).toBe(code);
      if (status === 403) expect(data.error).toMatch(/Firestore rules may not be published/i);
      expect(gemini.calls).not.toHaveBeenCalled();
    }
  );

  it.each([[403, "NOT_CONFIGURED"], [500, "AUTH_UNAVAILABLE"]])(
    "fails closed when the live invitation check returns %s",
    async (status, code) => {
      google.inviteStatus = status;
      const response = await cards(request(marking, as()));
      expect(response.status).toBe(503);
      const data = await response.json();
      expect(data.code).toBe(code);
      if (status === 403) expect(data.error).toMatch(/Firestore rules may not be published/i);
      expect(gemini.calls).not.toHaveBeenCalled();
    }
  );

  it("takes nothing about who you are from the body", async () => {
    const lie = { ...marking, email: "alice@example.com", uid: "alice" };
    expect((await cards(request(lie, as({ email: "eve@example.com", sub: "eve" })))).status).toBe(403);
    expect((await cards(request({ ...marking, uid: "bob" }, as()))).status).toBe(200);
    expect([...google.counters.keys()].join()).toContain("/rateLimits/alice/");
    expect([...google.counters.keys()].join()).not.toContain("bob");
  });
});

describe("rate limits", () => {
  const counter = (uid: string, bucket: string) =>
    google.counters.get(`projects/cadence-test/databases/(default)/documents/rateLimits/${uid}/buckets/${bucket}`);
  const fill = async (body: object, bucket: "study" | "generate") => {
    expect((await cards(request(body, as()))).status).toBe(200);
    counter("alice", bucket)!.count = RATE_LIMITS[bucket].limit - 1;
    expect((await cards(request(body, as()))).status).toBe(200);
  };

  it("counts with the student's own token and stops at the limit with a retry time", async () => {
    await fill(making, "generate");
    expect(google.tokensSeen.every((t) => t.startsWith("Bearer ey"))).toBe(true);
    gemini.calls.mockClear();
    const res = await cards(request(making, as()));
    expect(res.status).toBe(429);
    const wait = Number(res.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(3500);
    expect(wait).toBeLessThanOrEqual(3600);
    expect(await res.json()).toEqual({ code: "CADENCE_LIMIT", error: expect.stringContaining("Try again in 60 minutes") });
    expect(gemini.calls).not.toHaveBeenCalled();
    expect(counter("alice", "generate")!.count).toBe(RATE_LIMITS.generate.limit);
  });

  it("keeps marking open when card making is used up, and keeps students apart", async () => {
    await fill(making, "generate");
    expect((await cards(request(marking, as()))).status).toBe(200);
    expect((await cards(request(making, as({ sub: "bob", email: "bob@example.com" })))).status).toBe(200);
  });

  it.each(["study", "generate"] as const)("opens the %s limit again when its window passes", async (bucket) => {
    const body = bucket === "study" ? marking : making;
    vi.useFakeTimers({ toFake: ["Date"] });
    await fill(body, bucket);
    expect((await cards(request(body, as()))).status).toBe(429);
    vi.setSystemTime(Date.now() + RATE_LIMITS[bucket].windowSeconds * 1000 + 1000);
    expect((await cards(request(body, as()))).status).toBe(200);
    expect(counter("alice", bucket)!.count).toBe(1);
  });

  it("counts every one of twelve requests that arrive together, with or without a counter", async () => {
    for (const round of [1, 2]) {
      const results = await Promise.all(Array.from({ length: 12 }, () => cards(request(marking, as()))));
      expect(results.map((r) => r.status)).toEqual(Array(12).fill(200));
      expect(counter("alice", "study")!.count).toBe(12 * round);
    }
  });

  it("lets only the remaining number through when requests race for the last places", async () => {
    await fill(making, "generate");
    counter("alice", "generate")!.count = RATE_LIMITS.generate.limit - 3;
    gemini.calls.mockClear();
    const results = await Promise.all(Array.from({ length: 10 }, () => cards(request(making, as()))));
    expect(results.filter((r) => r.status === 200)).toHaveLength(3);
    const refused = results.filter((r) => r.status === 429);
    expect(refused).toHaveLength(7);
    expect(refused.every((r) => Number(r.headers.get("retry-after")) > 0)).toBe(true);
    expect(gemini.calls).toHaveBeenCalledTimes(3);
  });

  it.each([403, 500])("is closed when Firestore answers %s", async (status) => {
    google.firestoreStatus = status;
    for (const [, route, body] of routes) {
      const res = await route(request(body, as()));
      expect(res.status).toBe(503);
      expect((await res.json()).code).toBe("LIMIT_UNAVAILABLE");
    }
    expect(gemini.calls).not.toHaveBeenCalled();
  });

  it("uses the same buckets and windows as firestore.rules", () => {
    const rules = fs.readFileSync(path.join(process.cwd(), "firestore.rules"), "utf8");
    expect(RATE_LIMITS.study.windowSeconds).toBe(600);
    expect(RATE_LIMITS.generate.windowSeconds).toBe(3600);
    const [, bucket, a, aUnit, b, bUnit] = /bucket == '(\w+)' \? duration\.value\((\d+), '(\w)'\) : duration\.value\((\d+), '(\w)'\)/.exec(rules)!;
    const seconds = (n: string, unit: string) => Number(n) * { s: 1, m: 60, h: 3600 }[unit as "s" | "m" | "h"];
    expect(bucket).toBe("study");
    expect(seconds(a, aUnit)).toBe(RATE_LIMITS.study.windowSeconds);
    expect(seconds(b, bUnit)).toBe(RATE_LIMITS.generate.windowSeconds);
    const listed = /bucket in \[([^\]]+)\]/.exec(rules)![1].match(/\w+/g)!;
    expect(listed.sort()).toEqual(Object.keys(RATE_LIMITS).sort());
  });

  it("never logs a token or a key", async () => {
    google.firestoreStatus = 500;
    const token = idToken();
    await cards(request(marking, `Bearer ${token}`));
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(KEY);
  });
});

describe("/api/access", () => {
  const ask = (claims: Record<string, unknown> = {}) => access(request({}, as(claims), ""));

  it("lets in someone who is on both lists, without a Gemini key or using a limit", async () => {
    expect(await (await ask()).json()).toEqual({ ok: true });
    expect(google.counters.size).toBe(0);
  });

  it("says no to an uninvited account before looking anything up", async () => {
    const res = await ask({ email: "eve@example.com" });
    expect(res.status).toBe(403);
    expect(google.tokensSeen).toEqual([]);
  });

  it("says so when the database invite is missing", async () => {
    google.invites.delete("alice@example.com");
    const res = await ask();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("database list");
  });

  it.each([[403, "NOT_CONFIGURED"], [500, "AUTH_UNAVAILABLE"]])("stays closed when the invitation check answers %s", async (status, code) => {
    google.inviteStatus = status;
    const res = await ask();
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe(code);
  });

  it("needs a token", async () => {
    expect((await access(request({}, undefined, ""))).status).toBe(401);
  });
});

describe("signing keys", () => {
  it("fetches a newly added key, but not again for every made-up id", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Past any keys an earlier test left cached.
    vi.setSystemTime(Date.now() + 2 * 3600 * 1000);
    expect((await access(request({}, as(), ""))).status).toBe(200);
    google.rotate();
    const rotatedToken = () => `Bearer ${idToken({}, { kid: "k2", newKey: true })}`;
    vi.setSystemTime(Date.now() + 61_000);
    expect((await access(request({}, rotatedToken(), ""))).status).toBe(200);
    const fetches = google.keyFetches;
    for (let i = 0; i < 5; i++) await access(request({}, `Bearer ${idToken({}, { kid: `made-up-${i}` })}`, ""));
    expect(google.keyFetches).toBe(fetches);
  });
});

describe("Gemini key", () => {
  it.each(routes)("%s: a bad key is refused and not counted", async (_name, route, body) => {
    const res = await route(request(body, as(), "short"));
    expect(res.status).toBe(401);
    if (route === chat) expect((await res.json()).code).toBe("INVALID_KEY");
    expect(google.counters.size).toBe(0);
  });
});

describe("security response headers", () => {
  it("sets baseline security headers on every route", async () => {
    const config = (await import("../next.config")).default;
    const entries = await config.headers?.();
    expect(entries).toHaveLength(1);
    expect(entries?.[0].source).toBe("/:path*");
    const headers = Object.fromEntries((entries?.[0].headers ?? []).map(({ key, value }) => [key, value]));
    expect(headers).toMatchObject({
      "Strict-Transport-Security": "max-age=31536000",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
  });
});

describe("browser code", () => {
  it("sends every AI request through aiFetch, which adds the token", () => {
    const files = ["app", "components", "features", "lib"].flatMap((dir) =>
      fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(dir, f))
    );
    expect(files.filter((f) => /(?<![A-Za-z])fetch\(\s*["'`]\/api\//.test(fs.readFileSync(f, "utf8")))).toEqual([]);
    expect(files.filter((f) => /aiFetch\("\/api\//.test(fs.readFileSync(f, "utf8"))).length).toBe(9);
  });
});
