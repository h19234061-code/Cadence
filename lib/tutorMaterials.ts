import { loadMaterialFile, materialsForItem, type MaterialRecord } from "@/lib/materials";
import type { UploadedSlideAttachment } from "@/components/tutor/NotesUploadPanel";

const MAX_FILES = 4;
/** The same limit the chat route enforces. */
const MAX_BASE64_CHARS = 3_500_000;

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
  load?: typeof loadMaterialFile;
}): Promise<{ notesText: string; attachments: UploadedSlideAttachment[]; unopened: string[] }> {
  const { uid, materials, deadlineId, load = loadMaterialFile } = params;
  const attached = deadlineId ? materialsForItem(materials, deadlineId).attached : [];
  const notesText = [
    params.notesText,
    ...attached
      .filter((m) => m.kind === "note" && !params.notesText.includes(`--- ${m.name} ---`))
      .map((m) => `--- ${m.name} ---\n${m.text}`),
  ]
    .filter(Boolean)
    .join("\n\n");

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
