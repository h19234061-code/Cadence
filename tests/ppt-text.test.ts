import { describe, expect, it } from "vitest";
import { pptText } from "@/lib/pptText";

/** The smallest possible .ppt: header, table sector, directory sector, slide sector. */
function tinyPpt(text: string): ArrayBuffer {
  const bytes = new Uint8Array(512 * 4);
  const view = new DataView(bytes.buffer);
  const u32 = (at: number, value: number) => view.setUint32(at, value, true);
  u32(0, 0xe011cfd0);
  view.setUint16(0x1e, 9, true);
  u32(0x30, 1); // directory sector
  u32(0x44, 0xfffffffe);
  for (let i = 0; i < 109; i++) u32(0x4c + i * 4, i === 0 ? 0 : 0xffffffff);
  [0xfffffffd, 0xfffffffe, 0xfffffffe].forEach((v, i) => u32(512 + i * 4, v));
  const name = "PowerPoint Document";
  [...name].forEach((c, i) => view.setUint16(1024 + i * 2, c.charCodeAt(0), true));
  view.setUint16(1024 + 64, (name.length + 1) * 2, true);
  u32(1024 + 116, 2);
  u32(1024 + 120, 512);
  view.setUint16(1536 + 2, 0x0fa8, true);
  u32(1536 + 4, text.length);
  [...text].forEach((c, i) => (bytes[1544 + i] = c.charCodeAt(0)));
  return bytes.buffer;
}

describe("old PowerPoint files", () => {
  it("reads the slide text, one line per paragraph", () => {
    expect(pptText(tinyPpt("Naming compounds\rIonic bonds"))).toBe("Naming compounds\nIonic bonds");
  });

  it("says when a file isn't a PowerPoint", () => {
    expect(() => pptText(new ArrayBuffer(600))).toThrow("isn't a readable PowerPoint");
  });
});
