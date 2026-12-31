/**
 * Reads `.env.local`, including Firebase config pasted as JS object lines
 * (`apiKey: "..."`). Only NEXT_PUBLIC_* values may reach the browser. The server's
 * Gemini keys are returned separately and everything else is left to Next.js.
 */
const FIREBASE_KEYS: Record<string, string> = {
  apiKey: "NEXT_PUBLIC_FIREBASE_API_KEY",
  authDomain: "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  databaseURL: "NEXT_PUBLIC_FIREBASE_DATABASE_URL",
  projectId: "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  storageBucket: "NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET",
  messagingSenderId: "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
  appId: "NEXT_PUBLIC_FIREBASE_APP_ID",
  measurementId: "NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID",
};

const SERVER_KEYS = ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"];

// Next.js also reads `KEY: "value",` lines, but keeps the quotes and the comma.
const unwrap = (value: string) => value.replace(/^(["'])(.*)\1\s*,$/, "$2");

export function loadEnv(
  env: Record<string, string | undefined>,
  envLocal: string
): { publicEnv: Record<string, string>; serverEnv: Record<string, string> } {
  const resolved: Record<string, string> = {};
  for (const key of [...Object.values(FIREBASE_KEYS), ...SERVER_KEYS]) {
    const existing = env[key];
    if (existing) resolved[key] = unwrap(existing);
  }

  for (const line of envLocal.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    // Standard `KEY=VALUE`, then JS-object style `apiKey: "...",`
    const dotenv = trimmed.match(/^([a-zA-Z0-9_]+)\s*=\s*["']?([^"'\r\n]+)["']?$/);
    const object = dotenv ? null : trimmed.match(/^([a-zA-Z0-9_]+)\s*:\s*["']([^"']+)["']\s*,?$/);
    const match = dotenv ?? object;
    if (!match) continue;
    const key = object ? FIREBASE_KEYS[match[1]] ?? match[1] : match[1];
    if (!resolved[key]) resolved[key] = match[2].trim();
  }

  const entries = Object.entries(resolved);
  return {
    publicEnv: Object.fromEntries(entries.filter(([key]) => key.startsWith("NEXT_PUBLIC_"))),
    serverEnv: Object.fromEntries(entries.filter(([key]) => SERVER_KEYS.includes(key))),
  };
}
