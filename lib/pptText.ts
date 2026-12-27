/** Reads the text of an old PowerPoint (.ppt) file. */

const SIGNATURE = 0xe011cfd0;
/** Sector numbers from here up mean "free" or "end of chain". */
const END = 0xfffffffa;

/** A .ppt is a small file system. This returns the stream that holds the slides. */
function slideStream(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => view.getUint32(at, true);
  if (bytes.length < 512 || u32(0) !== SIGNATURE) throw new Error("it isn't a readable PowerPoint file");
  const size = 1 << view.getUint16(0x1e, true);
  const offset = (sector: number) => (sector + 1) * size;
  const perSector = size / 4;

  // The first 109 table sectors are listed in the header, the rest in a chain of their own.
  const tables: number[] = [];
  for (let i = 0; i < 109; i++) tables.push(u32(0x4c + i * 4));
  let extra = u32(0x44);
  for (let n = u32(0x48); n > 0 && extra < END; n--) {
    for (let i = 0; i < perSector - 1; i++) tables.push(u32(offset(extra) + i * 4));
    extra = u32(offset(extra) + (perSector - 1) * 4);
  }
  const next = (sector: number) => u32(offset(tables[Math.floor(sector / perSector)]) + (sector % perSector) * 4);
  const chain = (start: number) => {
    const sectors: number[] = [];
    for (let s = start; s < END; s = next(s)) {
      if (sectors.push(s) > bytes.length / size) throw new Error("the file is damaged");
    }
    return sectors;
  };

  for (const sector of chain(u32(0x30))) {
    for (let at = offset(sector); at < offset(sector) + size; at += 128) {
      const length = view.getUint16(at + 64, true);
      let name = "";
      for (let i = 0; i < length / 2 - 1 && i < 31; i++) name += String.fromCharCode(view.getUint16(at + i * 2, true));
      if (name !== "PowerPoint Document") continue;
      const total = u32(at + 120);
      const out = new Uint8Array(total);
      let filled = 0;
      for (const s of chain(u32(at + 116))) {
        const part = bytes.subarray(offset(s), offset(s) + Math.min(size, total - filled));
        out.set(part, filled);
        filled += part.length;
      }
      return out;
    }
  }
  throw new Error("it has no slides that can be read");
}

const MASTER = 0x03f8;
const ENCRYPTED = 0x2f14;
const UTF16_TEXT = 0x0fa0;
const BYTE_TEXT = 0x0fa8;

export function pptText(buffer: ArrayBuffer): string {
  const data = slideStream(new Uint8Array(buffer));
  const view = new DataView(data.buffer);
  const lines: string[] = [];
  let at = 0;
  while (at + 8 <= data.length) {
    const container = (view.getUint16(at, true) & 0xf) === 0xf;
    const type = view.getUint16(at + 2, true);
    const length = view.getUint32(at + 4, true);
    at += 8;
    if (type === ENCRYPTED) throw new Error("it's password protected");
    // Step inside containers. The master slide only holds "Click to edit" placeholders.
    if (container && type !== MASTER) continue;
    if (type === UTF16_TEXT || type === BYTE_TEXT) {
      const wide = type === UTF16_TEXT;
      let text = "";
      for (let i = at; i < at + length && i < data.length; i += wide ? 2 : 1) {
        text += String.fromCharCode(wide ? data[i] | (data[i + 1] << 8) : data[i]);
      }
      lines.push(...text.split(/[\r\v\n]+/).map((l) => l.trim()).filter((l) => l && l !== "*"));
    }
    at += length;
  }
  return lines.join("\n");
}
