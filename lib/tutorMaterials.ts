import { relevantExcerpt } from "@/lib/excerpt";
import { loadMaterialFile, materialsForItem, type MaterialRecord } from "@/lib/materials";
import type { UploadedSlideAttachment } from "@/components/tutor/NotesUploadPanel";

const MAX_FILES = 4;
/** How saved study guides are named (see lib/studyGuideMatch.ts). */
const GUIDE = "Auto: Study guide - ";
/** The same limit the chat route enforces. */
const MAX_BASE64_CHARS = 3_500_000;
const MAX_NOTE_CHARS = 80_000;

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3);

/**
 * Adds saved notes, most related to the current topic first, until the chat route's limit.
 * Matched class files (named "Auto:") from elsewhere in the class are added when they fit the topic.
 */
function addNotes(typed: string, materials: MaterialRecord[], attached: MaterialRecord[], query: string, vault: Array<{ title: string }>): string {
  // Older syncs saved a second copy of each file. The Vault's own file is newer, so it wins.
  const copies = new Set(vault.map((f) => `Auto: ${f.title}`.slice(0, 120)));
  const words = [...new Set(wordsOf(query))];
  const own = new Set(attached.map((m) => m.id));
  const ranked = materials
    .filter((m) => m.kind === "note" && !copies.has(m.name) && !typed.includes(`--- ${m.name} ---`))
    .map((m) => {
      const body = `${m.name} ${m.text}`.toLowerCase();
      return { m, own: own.has(m.id), score: words.filter((w) => body.includes(w)).length };
    })
    .filter((n) => n.own || (n.m.name.startsWith("Auto: ") && n.score > 0))
    // The test's own study guide goes first, and another test's guide stays out.
    .filter((n) => n.own || !n.m.name.startsWith(GUIDE))
    .sort(
      (a, b) =>
        Number(b.m.name.startsWith(GUIDE)) - Number(a.m.name.startsWith(GUIDE)) ||
        b.score - a.score ||
        Number(b.own) - Number(a.own)
    );
  let out = typed;
  const seen = new Set<string>();
  for (const { m } of ranked) {
    // The same matched file is saved once for each test it belongs to.
    if (seen.has(`${m.name}\n${m.text}`)) continue;
    seen.add(`${m.name}\n${m.text}`);
    const head = `${out ? "\n\n" : ""}--- ${m.name} ---\n`;
    const room = MAX_NOTE_CHARS - out.length - head.length;
    if (room < 800) break;
    out += head + relevantExcerpt(m.text, words, room).slice(0, room);
  }
  return out;
}

/** Adds the class's Vault items that mention the current topic, in whatever room is left. */
function addVault(typed: string, files: Array<{ title: string; text: string }>, query: string): string {
  const words = [...new Set(wordsOf(query))];
  const ranked = files
    .filter((f) => !typed.includes(`--- ${f.title} ---`) && !typed.includes(`--- Auto: ${f.title} ---`))
    .map((f) => {
      const body = `${f.title} ${f.text}`.toLowerCase();
      return { f, score: words.filter((w) => body.includes(w)).length };
    })
    .filter((n) => n.score > 0)
    .sort((a, b) => b.score - a.score);
  let out = typed;
  for (const { f } of ranked) {
    const head = `${out ? "\n\n" : ""}--- ${f.title} ---\n`;
    const room = MAX_NOTE_CHARS - out.length - head.length;
    if (room < 800) break;
    const share = Math.min(room, 20_000);
    out += head + relevantExcerpt(f.text, words, share).slice(0, share);
  }
  return out;
}

/**
 * Adds the material saved for a test to one tutor message, since the tutor keeps no files.
 * Files the student attached by hand take priority over saved ones.
 */
export async function withSavedMaterial(params: {
  uid: string;
  materials: MaterialRecord[];
  deadlineId: string | null;
  notesText: string;
  attachments: UploadedSlideAttachment[];
  /** The stage and question, used to pick which notes go first. */
  query?: string;
  /** The class's Vault items. */
  vault?: Array<{ title: string; text: string }>;
  load?: typeof loadMaterialFile;
}): Promise<{ notesText: string; attachments: UploadedSlideAttachment[]; unopened: string[] }> {
  const { uid, materials, deadlineId, load = loadMaterialFile } = params;
  const attached = deadlineId ? materialsForItem(materials, deadlineId).attached : [];
  const saved = deadlineId
    ? addNotes(params.notesText, materials, attached, params.query ?? "", params.vault ?? [])
    : params.notesText;
  const notesText = addVault(saved, params.vault ?? [], params.query ?? "");

  const attachments = [...params.attachments];
  const unopened: string[] = [];
  if (params.attachments.length === 0) {
    let size = 0;
    for (const material of attached.filter((m) => m.kind === "file")) {
      if (attachments.length >= MAX_FILES) break;
      try {
        const dataBase64 = await load(uid, material);
        if (size + dataBase64.length > MAX_BASE64_CHARS) continue;
        size += dataBase64.length;
        attachments.push({
          id: `saved_${material.id}`,
          name: material.name,
          mimeType: material.mime_type,
          dataBase64,
        });
      } catch {
        unopened.push(material.name);
      }
    }
  }
  return { notesText, attachments, unopened };
}
