import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { loadEnv } from "./lib/loadEnv";

/** Returns the values safe to put in the browser bundle. Server keys stay in process.env. */
function loadPublicEnv(): Record<string, string> {
  const envLocalPath = path.join(process.cwd(), ".env.local");
  const raw = fs.existsSync(envLocalPath) ? fs.readFileSync(envLocalPath, "utf8") : "";
  const { publicEnv, serverEnv } = loadEnv(process.env, raw);
  // Server keys go to the server's environment only. Platform values already won inside loadEnv.
  Object.assign(process.env, serverEnv);
  return publicEnv;
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  env: loadPublicEnv(),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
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
