// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { shrinkPhoto } from "@/lib/materials";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("shrinkPhoto", () => {
  it("returns the original file instead of creating a blank image when canvas context is unavailable", async () => {
    const image = { width: 1200, height: 900, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(image));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    const file = new File(["GIF89a"], "diagram.gif", { type: "image/gif" });
    const result = await shrinkPhoto(file);

    expect(result).toBe(file);
    expect(image.close).toHaveBeenCalledOnce();
  });
});
