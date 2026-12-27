/** Reads the words in PowerPoint and Word files. Both are ZIP archives of XML. Pictures aren't read. */

export const OFFICE_NAME = /\.(pptx|ppsx|docx)$/i;

interface Entry {
  name: string;
  method: number;
  size: number;
  offset: number;
}

const DAMAGED = "The file looks damaged.";

function listEntries(view: DataView): Entry[] {
  // The index sits at the end of a ZIP, before an optional comment of up to 64 KB.
  let end = view.byteLength - 22;
  const stop = Math.max(0, end - 0xffff);
  while (end >= stop && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < stop) throw new Error(DAMAGED);

  const decoder = new TextDecoder();
  const entries: Entry[] = [];
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n -= 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error(DAMAGED);
    const nameLength = view.getUint16(at + 28, true);
    entries.push({
      name: decoder.decode(new Uint8Array(view.buffer, at + 46, nameLength)),
      method: view.getUint16(at + 10, true),
      size: view.getUint32(at + 20, true),
      offset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

async function readEntry(view: DataView, entry: Entry): Promise<string> {
  const start =
    entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const bytes = new Uint8Array(view.buffer as ArrayBuffer, start, entry.size);
  if (entry.method === 0) return new TextDecoder().decode(bytes);
  if (entry.method !== 8) throw new Error(DAMAGED);
  const inflate = new DecompressionStream("deflate-raw");
  const writer = inflate.writable.getWriter();
  // A failure here also reaches the reading side, which reports it.
  void writer.write(new Uint8Array(bytes)).catch(() => {});
  void writer.close().catch(() => {});
  return new Response(inflate.readable).text();
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (whole, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const value = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return value <= 0x10ffff ? String.fromCodePoint(value) : whole;
  });
}

/** Text runs, with a new line at each paragraph. */
function textOf(xml: string): string {
  let out = "";
  const parts = /<[aw]:t(?:\s[^>]*)?>([^<]*)<\/[aw]:t>|<\/[aw]:p>|<w:br\b[^>]*\/>|<a:br\b|<w:tab\/>/g;
  for (const match of xml.matchAll(parts)) {
    if (match[1] !== undefined) out += decodeXml(match[1]);
    else out += match[0] === "<w:tab/>" ? "\t" : "\n";
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

const numberIn = (name: string) => Number(/(\d+)\.xml$/.exec(name)?.[1] ?? 0);

/** One string per slide (PowerPoint), or one for the whole document (Word). */
export async function officePages(buffer: ArrayBuffer, name: string): Promise<string[]> {
  const view = new DataView(buffer);
  const entries = listEntries(view);
  const matching = (path: RegExp) =>
    entries.filter((e) => path.test(e.name)).sort((a, b) => numberIn(a.name) - numberIn(b.name));
  const wanted = /\.docx$/i.test(name)
    ? matching(/^word\/document\.xml$/)
    : // Diagrams (SmartArt) keep their words outside the slide.
      [...matching(/^ppt\/slides\/slide\d+\.xml$/), ...matching(/^ppt\/diagrams\/data\d+\.xml$/)];
  if (wanted.length === 0) throw new Error(DAMAGED);
  const pages: string[] = [];
  for (const entry of wanted) pages.push(textOf(await readEntry(view, entry)));
  return pages;
}
