/**
 * Stands in for Google in route tests: real RSA-signed ID tokens, the public key list and
 * Firestore's REST API (public keys as PEM; Google sends them as certificates). It copies the API's preconditions but NOT firestore.rules, so it
 * says nothing about whether real Firebase sign-in or the published rules work.
 */
import { createSign, generateKeyPairSync } from "node:crypto";
import { vi } from "vitest";

export const PROJECT = "cadence-test";
const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const rotated = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function idToken(
  claims: Record<string, unknown> = {},
  options: { kid?: string; alg?: string; wrongKey?: boolean; newKey?: boolean } = {}
): string {
  const now = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: options.alg ?? "RS256", kid: options.kid ?? "k1" })}.${part({
    aud: PROJECT,
    iss: `https://securetoken.google.com/${PROJECT}`,
    sub: "alice",
    iat: now - 5,
    auth_time: now - 5,
    exp: now + 3600,
    email: "alice@example.com",
    email_verified: true,
    ...claims,
  })}`;
  const key = options.wrongKey ? stranger.privateKey : options.newKey ? rotated.privateKey : pair.privateKey;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(key).toString("base64url")}`;
}

interface Counter {
  count: number;
  windowStart: number;
  version: number;
}

interface Write {
  transform?: { document: string };
  update?: { name: string; fields: { count: { integerValue: string } } };
  currentDocument: { exists?: boolean; updateTime?: string };
  updateTransforms?: unknown[];
}

export function fakeGoogle() {
  vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", PROJECT);
  vi.stubEnv("ALLOWED_EMAILS", "alice@example.com, bob@example.com");
  const counters = new Map<string, Counter>();
  const pem = (key: typeof pair) => key.publicKey.export({ type: "spki", format: "pem" }).toString();
  const state = {
    counters,
    firestoreStatus: 0,
    inviteStatus: 0,
    revocationStatus: 0,
    tokensSeen: [] as string[],
    invites: new Set(["alice@example.com", "bob@example.com"]),
    revokedUsers: new Set<string>(),
    keys: { k1: pem(pair) } as Record<string, string>,
    keyFetches: 0,
    /** What Google's key list looks like after it adds a key. */
    rotate: () => void (state.keys.k2 = pem(rotated)),
  };

  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    if (url.includes("/robot/v1/metadata/x509/")) {
      state.keyFetches++;
      return Response.json(state.keys, { headers: { "cache-control": "max-age=60" } });
    }
    if (!url.startsWith("https://firestore.googleapis.com/")) throw new Error(`Unexpected request: ${url}`);
    state.tokensSeen.push(new Headers(init.headers).get("authorization") ?? "");

    const invite = /\/documents\/invites\/(.+)$/.exec(url)?.[1];
    if (invite) {
      if (state.inviteStatus) return new Response("{}", { status: state.inviteStatus });
      return new Response("{}", { status: state.invites.has(decodeURIComponent(invite)) ? 200 : 404 });
    }
    const revokedPrefix = "/documents/revokedUsers/";
    const revokedAt = url.lastIndexOf(revokedPrefix);
    const revoked = revokedAt >= 0 ? url.slice(revokedAt + revokedPrefix.length).split("?")[0] : "";
    if (revoked) {
      if (state.revocationStatus) return new Response("{}", { status: state.revocationStatus });
      return new Response("{}", { status: state.revokedUsers.has(decodeURIComponent(revoked)) ? 200 : 404 });
    }
    if (state.firestoreStatus) return new Response("{}", { status: state.firestoreStatus });
    if (!url.endsWith(":commit")) {
      const doc = counters.get(url.slice(url.indexOf("projects/")));
      if (!doc) return new Response("{}", { status: 404 });
      return Response.json({
        updateTime: String(doc.version),
        fields: {
          count: { integerValue: String(doc.count) },
          windowStart: { timestampValue: new Date(doc.windowStart).toISOString() },
        },
      });
    }
    const write = (JSON.parse(String(init.body)) as { writes: Write[] }).writes[0];
    if (write.transform) {
      // Firestore applies an increment to whatever is stored at that moment.
      const stored = counters.get(write.transform.document);
      if (!stored) return new Response("{}", { status: 404 });
      stored.count += 1;
      stored.version += 1;
      return Response.json({ writeResults: [{ transformResults: [{ integerValue: String(stored.count) }] }] });
    }
    const { update, currentDocument, updateTransforms } = write;
    const old = counters.get(update!.name);
    if (currentDocument.exists === false ? old : old?.version !== Number(currentDocument.updateTime)) {
      return new Response("{}", { status: 400 });
    }
    counters.set(update!.name, {
      count: Number(update!.fields.count.integerValue),
      windowStart: updateTransforms ? Date.now() : old!.windowStart,
      version: (old?.version ?? 0) + 1,
    });
    return Response.json({ writeResults: [{}] });
  });
  return state;
}
