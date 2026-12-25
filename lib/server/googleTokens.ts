import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

/** Server only. serverGoogleTokens/{uid} is closed to browsers by firestore.rules. */

export function serverConfig() {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const account = process.env.FIREBASE_SERVICE_ACCOUNT;
  const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY ?? "", "base64");
  if (!clientId || !clientSecret || !account || key.length !== 32) return null;
  return { clientId, clientSecret, account, key };
}

export type ServerConfig = NonNullable<ReturnType<typeof serverConfig>>;

function app(config: ServerConfig) {
  return getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(config.account) as object) });
}

export async function verifyUser(config: ServerConfig, request: Request): Promise<DecodedIdToken | null> {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return null;
  try {
    return await getAuth(app(config)).verifyIdToken(token, true);
  } catch {
    return null;
  }
}

export function encrypt(text: string, key: Buffer, uid: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(uid)); // a copied record can't be used by another account
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function decrypt(value: string, key: Buffer, uid: string): string {
  const data = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(uid));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

export function tokenDoc(config: ServerConfig, uid: string) {
  return getFirestore(app(config)).collection("serverGoogleTokens").doc(uid);
}
