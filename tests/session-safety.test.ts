import { describe, expect, it } from "vitest";
import { savedIsNewer, trimHistory, within } from "@/lib/sessionSafety";
import { splitNotes } from "@/lib/splitNotes";

describe("session safety", () => {
  it("keeps the newest messages that fit, counting bytes", () => {
    const messages = ["a", "b", "c"].map((id) => ({ id, text: "é".repeat(100) }));
    expect(trimHistory(messages, 500).map((m) => m.id)).toEqual(["b", "c"]);
  });

  it("takes the saved copy only when it is newer than the screen", () => {
    const screen = [{ created_at: "2026-12-26T10:00:00.000Z" }];
    expect(savedIsNewer(screen, "2026-12-26T11:00:00.000Z")).toBe(true);
    expect(savedIsNewer(screen, "2026-12-26T09:00:00.000Z")).toBe(false);
  });

  it("gives up on a read that never answers", async () => {
    await expect(within(new Promise(() => {}), 5)).resolves.toBeUndefined();
  });

  it("splits long text into note-sized parts and says when some was cut", () => {
    const short = splitNotes("line\n".repeat(8000));
    expect(short.cut).toBe(false);
    expect(short.parts.every((p) => p.length <= 19_000)).toBe(true);
    expect(splitNotes("x".repeat(200_000)).cut).toBe(true);
  });
});
