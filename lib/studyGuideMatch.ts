import { isStudyGuide } from "@/lib/classify";
import type { CourseRecord, DeadlineRecord } from "@/lib/firestore";
import { readGeminiKey } from "@/lib/geminiKey";
import {
  fetchMaterials,
  loadMaterialFile,
  saveNoteMaterial,
  type MaterialRecord,
} from "@/lib/materials";
import { extractPages } from "@/features/vault/extract";
import { saveVaultItems } from "@/features/vault/repository";
import { suggestMaterialRole } from "@/features/vault/roles";

const DRIVE = "https://www.googleapis.com/drive/v3/files";
const AUTO = "Auto: ";
/** The chat route sends 20,000 characters of notes, shared by up to 4 files. */
const NOTE_CHARS = 4_800;
const MAX_INLINE_BYTES = 2.5 * 1024 * 1024;

export interface DriveRef {
  id: string;
  title: string;
}

export interface ClassFiles {
  courseName: string;
  /** Newest first. `postId` is the Classroom material the file came from. */
  files: Array<DriveRef & { postId: string }>;
}

interface Post {
  id?: string;
  materials?: Array<{ driveFile?: { driveFile?: { id?: string; title?: string } } }>;
}

export function driveFilesOf(posts: Post[]): ClassFiles["files"] {
  const seen = new Set<string>();
  return posts.flatMap((post) =>
    (post.materials ?? []).flatMap((entry) => {
      const file = entry.driveFile?.driveFile;
      if (!file?.id || seen.has(file.id)) return [];
      seen.add(file.id);
      return [{ id: file.id, title: file.title ?? "Class file", postId: post.id ?? "" }];
    })
  );
}

interface Content {
  text: string;
  /** Set for photos and scans, which only Gemini can read. */
  inline?: { mimeType: string; data: string };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function readBytes(buffer: ArrayBuffer, name: string, mimeType: string): Promise<Content> {
  const inline = () =>
    buffer.byteLength <= MAX_INLINE_BYTES
      ? { mimeType, data: toBase64(new Uint8Array(buffer)) }
      : undefined;
  if (mimeType.startsWith("image/")) return { text: "", inline: inline() };
  if (mimeType !== "application/pdf" && !mimeType.startsWith("text/")) return { text: "" };
  const fileName = mimeType.startsWith("text/") ? `${name}.txt` : name;
  try {
    const pages = await extractPages(new File([buffer], fileName, { type: mimeType }));
    return { text: pages.join("\n") };
  } catch {
    return { text: "", inline: inline() };
  }
}

async function readDriveFile(file: DriveRef, token: string): Promise<Content> {
  const init = () => ({
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  const url = `${DRIVE}/${encodeURIComponent(file.id)}`;
  const meta = await fetch(`${url}?fields=mimeType,size&supportsAllDrives=true`, init());
  if (!meta.ok) throw new Error(`Drive ${meta.status}`);
  const { mimeType = "", size } = (await meta.json()) as { mimeType?: string; size?: string };
  if (Number(size ?? 0) > 10 * 1024 * 1024) return { text: "" };
  const isGoogleText =
    mimeType === "application/vnd.google-apps.document" ||
    mimeType === "application/vnd.google-apps.presentation";
  const res = await fetch(
    isGoogleText ? `${url}/export?mimeType=text%2Fplain` : `${url}?alt=media&supportsAllDrives=true`,
    init()
  );
  if (!res.ok) throw new Error(`Drive ${res.status}`);
  if (isGoogleText) return { text: await res.text() };
  return readBytes(await res.arrayBuffer(), file.title, mimeType);
}

async function readMaterial(uid: string, material: MaterialRecord): Promise<Content> {
  if (material.kind === "note") return { text: material.text };
  const data = await loadMaterialFile(uid, material);
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return readBytes(bytes.buffer, material.name, material.mime_type);
}

/**
 * For each upcoming test with a study guide (uploaded, or posted on Classroom), saves the matching
 * class files to that test's materials (for the tutor) and to the Vault (for drills).
 * Returns a sentence for the sync banner.
 */
export async function matchStudyGuides(params: {
  uid: string;
  token: string;
  today: string;
  courses: CourseRecord[];
  deadlines: DeadlineRecord[];
  classFiles: ClassFiles[];
}): Promise<string> {
  const { uid, token, today, courses, deadlines, classFiles } = params;
  const key = readGeminiKey();
  if (!classFiles.some((c) => c.files.length > 0)) return "";
  if (!key) return " Add your Gemini key in Settings to match study guides.";

  const materials = await fetchMaterials(uid);
  let added = 0;
  let handled = 0;
  let blocked = false;
  let failed = false;

  for (const deadline of deadlines) {
    if (handled >= 3) break;
    if (deadline.due_date && deadline.due_date < today) continue;
    const attached = materials.filter((m) => m.deadline_ids.includes(deadline.id));
    if (attached.some((m) => m.name.startsWith(AUTO))) continue; // already matched
    const course = courses.find((c) => c.id === deadline.course_id);
    const files = classFiles.find(
      (c) => c.courseName.split(" - ")[0].trim().toLowerCase() === course?.name.toLowerCase()
    )?.files;
    if (!course || !files) continue;
    const uploaded = attached.find((m) => isStudyGuide(m.name));
    const postId = deadline.google_event_id?.startsWith("gcm_")
      ? deadline.google_event_id.slice(4)
      : "";
    const posted = files.find((f) => f.postId === postId && isStudyGuide(deadline.title));
    if (!uploaded && !posted) continue;
    handled += 1;

    try {
      const guide = uploaded
        ? await readMaterial(uid, uploaded)
        : await readDriveFile(posted!, token);
      if (!guide.text.trim() && !guide.inline) continue;

      const read: Array<DriveRef & { text: string }> = [];
      for (const file of files.filter((f) => f.id !== posted?.id).slice(0, 20)) {
        try {
          const { text } = await readDriveFile(file, token);
          if (text.trim()) read.push({ id: file.id, title: file.title, text: text.trim() });
        } catch (err) {
          if (err instanceof Error && err.message === "Drive 403") blocked = true;
        }
      }
      if (read.length === 0) continue;

      const res = await fetch("/api/study-guide", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gemini-key": key },
        body: JSON.stringify({
          guide: guide.inline ?? { text: guide.text },
          candidates: read.map((f) => ({ id: f.id, title: f.title, excerpt: f.text.slice(0, 800) })),
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) {
        failed = true;
        continue;
      }
      const { ids } = (await res.json()) as { ids: string[] };
      const picked = read.filter((f) => ids.includes(f.id));
      if (picked.length === 0) continue;

      const saved = await saveVaultItems(
        uid,
        picked.map((f) => ({
          title: f.title,
          text: f.text,
          classId: course.id,
          topic: "materials",
          sourceType: "notes" as const,
          materialRole: suggestMaterialRole(f.title),
          visualRefs: [],
          schedule: null,
          scope: "",
          externalSourceId: `classroom-file:${f.id}`,
        }))
      );
      if (!saved.ok) failed = true;
      for (const f of picked) {
        await saveNoteMaterial({
          uid,
          courseId: course.id,
          deadlineId: deadline.id,
          name: `${AUTO}${f.title}`,
          text: f.text.slice(0, NOTE_CHARS),
        });
        added += 1;
      }
    } catch (err) {
      if (err instanceof Error && err.message === "Drive 403") blocked = true;
      else failed = true;
    }
  }

  return [
    added > 0 ? ` Matched ${added} class file${added === 1 ? "" : "s"} to study guides.` : "",
    blocked ? " Some Drive files were blocked: allow Drive access and check the Drive API is on." : "",
    failed ? " A study guide couldn't be matched: sync again to retry." : "",
  ].join("");
}
