import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // lib/__tests__ uses node:test, so Vitest only runs tests/
  test: { include: ["tests/**/*.test.{ts,tsx}"] },
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
});
