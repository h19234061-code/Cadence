import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

/**
 * Reads Firebase config values from `.env.local` even when formatted as
 * key-value JS object lines (e.g. `apiKey: "..."`) rather than dotenv syntax,
 * while keeping `.env.local` untouched and preferring explicit `NEXT_PUBLIC_*` vars.
 */
function loadFirebaseEnvFromLocal(): Record<string, string> {
  const keyMap: Record<string, string> = {
    apiKey: "NEXT_PUBLIC_FIREBASE_API_KEY",
    authDomain: "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
    databaseURL: "NEXT_PUBLIC_FIREBASE_DATABASE_URL",
    projectId: "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
    storageBucket: "NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET",
    messagingSenderId: "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
    appId: "NEXT_PUBLIC_FIREBASE_APP_ID",
    measurementId: "NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID",
    GEMINI_API_KEY: "GEMINI_API_KEY",
    GOOGLE_GENERATIVE_AI_API_KEY: "GOOGLE_GENERATIVE_AI_API_KEY",
  };

  const resolved: Record<string, string> = {};
  for (const envKey of Object.values(keyMap)) {
    const existing = process.env[envKey];
    if (existing) {
      resolved[envKey] = existing;
    }
  }

  const envLocalPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envLocalPath)) {
    return resolved;
  }

  const raw = fs.readFileSync(envLocalPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Support standard dotenv `KEY=VALUE`
    const eqMatch = trimmed.match(/^([a-zA-Z0-9_]+)\s*=\s*["']?([^"'\r\n]+)["']?$/);
    if (eqMatch) {
      const [, envKey, value] = eqMatch;
      if (!resolved[envKey]) {
        resolved[envKey] = value.trim();
      }
      continue;
    }

    // Support JS-object style `apiKey: "...",`
    const objMatch = trimmed.match(/^([a-zA-Z0-9_]+)\s*:\s*["']([^"']+)["']\s*,?$/);
    if (objMatch) {
      const [, propKey, value] = objMatch;
      const mappedEnvKey = keyMap[propKey] || propKey;
      if (!resolved[mappedEnvKey]) {
        resolved[mappedEnvKey] = value.trim();
      }
    }
  }

  return resolved;
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  env: loadFirebaseEnvFromLocal(),
  experimental: {
    turbopackPluginRuntimeStrategy: "forceWorkerThreads",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
