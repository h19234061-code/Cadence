import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "@/lib/server/googleTokens";

describe("token encryption", () => {
  it("round-trips for the owner only", () => {
    const key = Buffer.alloc(32, 7);
    const stored = encrypt("refresh", key, "alice");
    expect(stored).not.toContain("refresh");
    expect(decrypt(stored, key, "alice")).toBe("refresh");
    expect(() => decrypt(stored, key, "bob")).toThrow();
  });
});
