/**
 * Server only. Proves who is calling an AI route and that they are invited.
 * Firebase ID tokens are checked against Google's public keys, so no service account is needed.
 */
import { createPublicKey, verify } from "node:crypto";
import { ApiError } from "@/lib/apiValidation";

const KEYS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const FIRESTORE_RULES_NOT_READY =
  "Cadence can't read the required access record. The current Firestore rules may not be published; ask the owner to deploy the project's current firestore.rules, then try again.";

const SKEW_SECONDS = 60;

export interface ApiUser {
  uid: string;
  /** The caller's own verified token, used to reach their Firestore data as them. */
  token: string;
  projectId: string;
  /** Verified and normalised. */
  email: string;
}

/** Certificates in PEM form, by key id. */
let cache: { keys: Map<string, string>; expires: number; fetched: number } | null = null;

async function certificate(kid: string): Promise<string | undefined> {
  const now = Date.now();
  // An unknown key id refetches at most once a minute, so made-up ids can't force requests.
  if (!cache || now >= cache.expires || (!cache.keys.has(kid) && now - cache.fetched > 60_000)) {
    try {
      const res = await fetch(KEYS_URL, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error("keys");
      const body = (await res.json()) as Record<string, string>;
      const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 3600);
      cache = { keys: new Map(Object.entries(body)), expires: now + maxAge * 1000, fetched: now };
    } catch {
      throw new ApiError(503, "Couldn't check your sign-in just now. Try again.", "AUTH_UNAVAILABLE");
    }
  }
  return cache.keys.get(kid);
}

export const normaliseEmail = (email: string) => email.normalize("NFC").trim().toLowerCase();

/** The invited addresses, or null when the list is missing or any entry isn't an address. */
export function allowedEmails(raw: string | undefined): Set<string> | null {
  const entries = (raw ?? "").split(/[,;\s]+/).filter(Boolean).map(normaliseEmail);
  const valid = entries.length > 0 && entries.every((e) => /^[^@"'<>]+@[^@"'<>]+\.[^@"'<>.]+$/.test(e));
  return valid ? new Set(entries) : null;
}

const signedOut = () => new ApiError(401, "Your sign-in has expired or is missing. Sign in again.", "AUTH");

function decode(part: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
  } catch {
    // Falls through to the refusal below.
  }
  throw signedOut();
}

export async function requireUser(request: Request): Promise<ApiUser> {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(
    request.headers.get("authorization") ?? ""
  )?.[1];
  if (!token || token.length > 8192) throw signedOut();

  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const allowed = allowedEmails(process.env.ALLOWED_EMAILS);
  if (!projectId || !allowed) {
    console.error("Cadence is closed: check NEXT_PUBLIC_FIREBASE_PROJECT_ID and ALLOWED_EMAILS.");
    throw new ApiError(503, "Cadence isn't set up yet.", "NOT_CONFIGURED");
  }

  const [head, body, signature] = token.split(".");
  const header = decode(head);
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw signedOut();
  const pem = await certificate(header.kid);
  if (!pem) throw signedOut();
  const genuine = verify(
    "RSA-SHA256",
    Buffer.from(`${head}.${body}`),
    createPublicKey(pem),
    Buffer.from(signature, "base64url")
  );
  if (!genuine) throw signedOut();

  const claims = decode(body);
  const now = Math.floor(Date.now() / 1000);
  const past = (value: unknown) => typeof value === "number" && value <= now + SKEW_SECONDS;
  if (
    claims.aud !== projectId ||
    claims.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 128 || claims.sub.includes("/") ||
    typeof claims.exp !== "number" || claims.exp <= now ||
    !past(claims.iat) || !past(claims.auth_time)
  ) {
    throw signedOut();
  }
  // The address comes only from the signed token, never from anything else in the request.
  if (claims.email_verified !== true || typeof claims.email !== "string" || !allowed.has(normaliseEmail(claims.email))) {
    throw new ApiError(403, "This account isn't invited to use Cadence.", "NOT_INVITED");
  }

  const email = normaliseEmail(claims.email);
  // Check the live invitation on every protected API request. Removing an invite therefore
  // revokes AI/API access immediately, even while an otherwise-valid ID token is still cached.
  const invite = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/invites/${encodeURIComponent(email)}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(8_000) }
  ).catch(() => null);
  if (invite?.status === 404) {
    throw new ApiError(403, "Your invitation isn't finished: the owner still needs to add you to the database list.", "NOT_INVITED");
  }
  if (!invite?.ok) {
    console.error("Invitation check failed. Are the current firestore.rules published?", invite?.status ?? "no answer");
    throw new ApiError(
      503,
      invite?.status === 403 ? FIRESTORE_RULES_NOT_READY : "Couldn't check your invitation just now. Try again shortly.",
      invite?.status === 403 ? "NOT_CONFIGURED" : "AUTH_UNAVAILABLE"
    );
  }

  // A deleted Firebase Auth account can leave an already-issued ID token valid for a
  // short time. The immutable Firestore tombstone closes that gap immediately.
  const revocation = await fetch(
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/revokedUsers/${encodeURIComponent(claims.sub)}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(8_000) }
  ).catch(() => null);
  if (revocation?.ok) {
    throw new ApiError(403, "This account has been deleted and its access has been revoked.", "ACCOUNT_REVOKED");
  }
  if (revocation?.status !== 404) {
    console.error("Account revocation check failed. Are the current firestore.rules published?", revocation?.status ?? "no answer");
    throw new ApiError(
      503,
      revocation?.status === 403 ? FIRESTORE_RULES_NOT_READY : "Couldn't verify account access just now. Try again shortly.",
      revocation?.status === 403 ? "NOT_CONFIGURED" : "AUTH_UNAVAILABLE"
    );
  }

  return { uid: claims.sub, token, projectId, email };
}
