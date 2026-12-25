import { NextResponse } from "next/server";
import { decrypt, encrypt, serverConfig, tokenDoc, verifyUser, type ServerConfig } from "@/lib/server/googleTokens";

interface TokenReply {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  error?: string;
}

const fail = (status: number, error: string) => NextResponse.json({ error }, { status });

async function google(config: ServerConfig, params: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...params }),
    signal: AbortSignal.timeout(10_000),
  });
  return (await res.json()) as TokenReply;
}

const revoke = (token: string) =>
  fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);

async function session(request: Request) {
  const config = serverConfig();
  if (!config) return fail(503, "Automatic sync isn't set up on the server.");
  const user = await verifyUser(config, request);
  return user ? { config, user } : fail(401, "Sign in again.");
}

/** A fresh short-lived access token for the signed-in person. */
export async function GET(request: Request) {
  const current = await session(request);
  if (current instanceof NextResponse) return current;
  const { config, user } = current;
  try {
    const ref = tokenDoc(config, user.uid);
    const stored = (await ref.get()).data()?.token as string | undefined;
    if (!stored) return fail(404, "Not connected.");
    const reply = await google(config, {
      grant_type: "refresh_token",
      refresh_token: decrypt(stored, config.key, user.uid),
    });
    if (reply.error === "invalid_grant") {
      await ref.delete();
      return fail(410, "Google access expired. Connect again in Settings.");
    }
    if (!reply.access_token) return fail(502, "Google didn't respond.");
    return NextResponse.json({ accessToken: reply.access_token }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail(500, "Couldn't reach your Google connection.");
  }
}

/** Trades the one-time code from the Google window for a long-term token. */
export async function POST(request: Request) {
  const current = await session(request);
  if (current instanceof NextResponse) return current;
  const { config, user } = current;
  try {
    const { code } = (await request.json()) as { code?: string };
    if (!code) return fail(400, "Missing code.");
    const reply = await google(config, { grant_type: "authorization_code", code, redirect_uri: "postmessage" });
    // This came straight from Google over TLS, so reading it without a signature check is safe.
    const identity = JSON.parse(
      Buffer.from(reply.id_token?.split(".")[1] ?? "", "base64url").toString() || "{}"
    ) as { sub?: string };
    const expected = (user.firebase.identities["google.com"] as string[] | undefined)?.[0];
    if (!identity.sub || identity.sub !== expected) {
      return fail(403, "Use the same Google account you sign in to Cadence with.");
    }
    if (!reply.refresh_token) {
      // Google only sends it on a first approval, so reset the approval and ask again.
      if (reply.access_token) await revoke(reply.access_token);
      return fail(409, "Google needs a fresh approval. Tap Connect once more.");
    }
    await tokenDoc(config, user.uid).set({
      token: encrypt(reply.refresh_token, config.key, user.uid),
      updatedAt: new Date().toISOString(),
    });
    return NextResponse.json({ connected: true });
  } catch {
    return fail(500, "Couldn't connect Google.");
  }
}

export async function DELETE(request: Request) {
  const current = await session(request);
  if (current instanceof NextResponse) return current;
  const { config, user } = current;
  try {
    const ref = tokenDoc(config, user.uid);
    const stored = (await ref.get()).data()?.token as string | undefined;
    if (stored) {
      await ref.delete();
      await revoke(decrypt(stored, config.key, user.uid));
    }
    return NextResponse.json({ connected: false });
  } catch {
    return fail(500, "Couldn't disconnect Google.");
  }
}
