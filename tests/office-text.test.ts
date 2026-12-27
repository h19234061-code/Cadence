import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { officePages } from "@/features/vault/officeText";

/** A minimal ZIP with compressed entries, which is what Office files are. */
function zip(files: Record<string, string>): ArrayBuffer {
  const locals: Buffer[] = [];
  const index: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const path = Buffer.from(name);
    const data = deflateRawSync(Buffer.from(content));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, path, data);
    index.push(entry, path);
    offset += 30 + path.length + data.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end])).buffer;
}

const slide = (text: string) => `<p:sld><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`;

describe("officePages", () => {
  it("reads slides in number order, with diagram words last", async () => {
    const file = zip({
      "ppt/slides/slide10.xml": slide("Ten"),
      "ppt/slides/slide2.xml": slide("Acids &amp; bases &#x2192; salt"),
      "ppt/diagrams/data1.xml": slide("Diagram"),
    });
    expect(await officePages(file, "a.pptx")).toEqual(["Acids & bases → salt", "Ten", "Diagram"]);
  });

  it("reads Word paragraphs and ignores table tags", async () => {
    const file = zip({
      "word/document.xml":
        '<w:body><w:tbl><w:p><w:r><w:t xml:space="preserve">NaCl </w:t></w:r><w:r><w:t>salt</w:t></w:r></w:p></w:tbl><w:p><w:r><w:t>Next</w:t></w:r></w:p></w:body>',
    });
    expect(await officePages(file, "a.docx")).toEqual(["NaCl salt\nNext"]);
  });

  it("refuses a file that isn't really a PowerPoint", async () => {
    await expect(officePages(new TextEncoder().encode("not a zip file at all, just text").buffer, "a.pptx")).rejects.toThrow("damaged");
  });
});
