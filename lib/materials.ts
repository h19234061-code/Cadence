import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDocs,
  getDocsFromCache,
  query,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { settleWrite } from "@/lib/settleWrite";

/**
 * Study material (slides, PDFs, photos, notes) saved for a class and optionally attached to
 * specific tests, quizzes, or assignments. One class library, reusable across every item.
 *
 *   users/{uid}/materials/{id}                 -> details (this file's MaterialRecord)
 *   users/{uid}/materials/{id}/chunks/{000..}  -> the file itself, as base64 text in pieces
 *
 * Files are split into pieces because a single Firestore document is limited to 1 MB.
 */
export interface MaterialRecord {
  id: string;
  course_id: string;
  /** The tests/quizzes/assignments this material is attached to. Empty means class library only. */
  deadline_ids: string[];
  name: string;
  kind: "file" | "note";
  mime_type: string;
  size_bytes: number;
  /** The text of a note (empty for files). */
  text: string;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}

export const MATERIAL_MAX_FILE_BYTES = 2.5 * 1024 * 1024;
export const MATERIAL_MAX_NOTE_CHARS = 20_000;
export const MATERIAL_TOTAL_LIMIT_BYTES = 25 * 1024 * 1024;
const CHUNK_CHARS = 700_000;

/** An error whose message is already written for the student. */
export class MaterialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MaterialError";
  }
}

function requireDb(): Firestore {
  if (!db) {
    throw new Error("Cloud Firestore is not configured.");
  }
  return db;
}

// ------------------------------------------------------------------ pure helpers

export function splitIntoChunks(data: string, size: number = CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < data.length; start += size) {
    chunks.push(data.slice(start, start + size));
  }
  return chunks;
}

export function usedBytes(materials: MaterialRecord[]): number {
  return materials.reduce((sum, m) => sum + m.size_bytes, 0);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(Math.round((bytes / (1024 * 1024)) * 10) / 10).toString()} MB`;
}

/** Materials for one item first, then everything else in the class. */
export function materialsForItem(
  materials: MaterialRecord[],
  deadlineId: string | null
): { attached: MaterialRecord[]; others: MaterialRecord[] } {
  if (!deadlineId) return { attached: [], others: materials };
  return {
    attached: materials.filter((m) => m.deadline_ids.includes(deadlineId)),
    others: materials.filter((m) => !m.deadline_ids.includes(deadlineId)),
  };
}

/** The IDs that stored the chunks of a file, in order. */
function chunkIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => String(i).padStart(3, "0"));
}

function toRecord(id: string, data: Partial<MaterialRecord>): MaterialRecord {
  return {
    id,
    course_id: data.course_id ?? "",
    deadline_ids: Array.isArray(data.deadline_ids) ? data.deadline_ids : [],
    name: data.name ?? "Untitled",
    kind: data.kind === "note" ? "note" : "file",
    mime_type: data.mime_type ?? "",
    size_bytes: typeof data.size_bytes === "number" ? data.size_bytes : 0,
    text: data.text ?? "",
    chunk_count: typeof data.chunk_count === "number" ? data.chunk_count : 0,
    created_at: data.created_at ?? "",
    updated_at: data.updated_at ?? "",
  };
}

function cleanName(name: string, fallback: string): string {
  const trimmed = name.trim().slice(0, 120);
  return trimmed || fallback;
}

/** Returns the decoded byte length of canonical standard Base64, or null when malformed. */
export function base64ByteLength(data: string): number | null {
  if (!data || data.length % 4 !== 0) return null;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
    return null;
  }
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

/** Re-saves a large photo as a smaller JPEG. Other files come back unchanged. */
export async function shrinkPhoto(file: File): Promise<File> {
  // Gemini doesn't read GIF or BMP, so those are converted whatever their size.
  const convert = /^image\/(gif|bmp|x-ms-bmp)$/.test(file.type);
  if (!convert && (file.size <= MATERIAL_MAX_FILE_BYTES || !/^image\/(jpeg|png|webp)$/.test(file.type))) return file;
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 2200 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d");
  if (!context) {
    image.close();
    return file;
  }
  // JPEG has no transparency, so see-through areas would turn black and hide dark writing.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  return blob ? new File([blob], file.name.replace(/\.(gif|bmp)$/i, ".jpg"), { type: "image/jpeg" }) : file;
}

// ------------------------------------------------------------------- reading

/** Metadata for saved materials (not the files themselves). Pass a class to narrow it. */
export async function fetchMaterials(uid: string, courseId?: string, cached = false): Promise<MaterialRecord[]> {
  const firestore = requireDb();
  const base = collection(firestore, "users", uid, "materials");
  const snap = await (cached ? getDocsFromCache : getDocs)(courseId ? query(base, where("course_id", "==", courseId)) : base);
  return snap.docs
    .map((d) => toRecord(d.id, d.data() as Partial<MaterialRecord>))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

const INCOMPLETE_FILE_MESSAGE = "That file looks incomplete. Delete it and upload it again.";

/**
 * Joins stored chunks only when every expected chunk is present, correctly indexed and non-empty.
 * Checking count alone can silently accept duplicate/malformed indexes and corrupt the file.
 */
export function joinMaterialChunks(
  chunks: Array<{ id: string; index?: unknown; data?: unknown }>,
  expectedCount: number,
  expectedByteLength?: number
): string {
  if (!Number.isSafeInteger(expectedCount) || expectedCount < 1 || chunks.length !== expectedCount) {
    throw new MaterialError(INCOMPLETE_FILE_MESSAGE);
  }

  const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  const pieces: string[] = [];
  for (let index = 0; index < expectedCount; index += 1) {
    const chunk = byId.get(String(index).padStart(3, "0"));
    if (!chunk || chunk.index !== index || typeof chunk.data !== "string" || chunk.data.length === 0) {
      throw new MaterialError(INCOMPLETE_FILE_MESSAGE);
    }
    pieces.push(chunk.data);
  }
  const joined = pieces.join("");
  const actualByteLength = base64ByteLength(joined);
  if (
    actualByteLength === null ||
    (expectedByteLength !== undefined && actualByteLength !== expectedByteLength)
  ) {
    throw new MaterialError(INCOMPLETE_FILE_MESSAGE);
  }
  return joined;
}

/** Loads a saved file and returns it as base64, ready to send to the tutor. */
export async function loadMaterialFile(uid: string, material: MaterialRecord): Promise<string> {
  const firestore = requireDb();
  const snap = await getDocs(
    collection(firestore, "users", uid, "materials", material.id, "chunks")
  );
  return joinMaterialChunks(
    snap.docs.map((d) => ({ ...(d.data() as { index?: unknown; data?: unknown }), id: d.id })),
    material.chunk_count,
    material.size_bytes
  );
}

// ------------------------------------------------------------------- writing

export async function saveFileMaterial(params: {
  uid: string;
  courseId: string;
  deadlineId: string | null;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
}): Promise<MaterialRecord> {
  const firestore = requireDb();
  if (!Number.isSafeInteger(params.sizeBytes) || params.sizeBytes <= 0 || !params.dataBase64) {
    throw new MaterialError("That file is empty or has invalid size information.");
  }
  if (params.sizeBytes > MATERIAL_MAX_FILE_BYTES) {
    throw new MaterialError("That file is over 2.5 MB. Try fewer pages or a smaller file.");
  }
  if (base64ByteLength(params.dataBase64) !== params.sizeBytes) {
    throw new MaterialError("That file couldn't be read correctly. Please upload it again.");
  }
  const existing = await fetchMaterials(params.uid);
  if (usedBytes(existing) + params.sizeBytes > MATERIAL_TOTAL_LIMIT_BYTES) {
    throw new MaterialError(
      "Your material library is full (25 MB). Delete something you no longer need."
    );
  }

  const ref = doc(collection(firestore, "users", params.uid, "materials"));
  const chunks = splitIntoChunks(params.dataBase64);
  const now = new Date().toISOString();
  const record: MaterialRecord = {
    id: ref.id,
    course_id: params.courseId,
    deadline_ids: params.deadlineId ? [params.deadlineId] : [],
    name: cleanName(params.name, "Untitled file"),
    kind: "file",
    mime_type: params.mimeType || "application/octet-stream",
    size_bytes: params.sizeBytes,
    text: "",
    chunk_count: chunks.length,
    created_at: now,
    updated_at: now,
  };

  const { id: _ignored, ...stored } = record;
  void _ignored;
  const batch = writeBatch(firestore);
  batch.set(ref, stored);
  chunkIds(chunks.length).forEach((chunkId, index) => {
    batch.set(doc(firestore, "users", params.uid, "materials", ref.id, "chunks", chunkId), {
      index,
      data: chunks[index],
    });
  });
  await settleWrite(batch.commit());
  return record;
}

export async function saveNoteMaterial(params: {
  uid: string;
  courseId: string;
  deadlineId: string | null;
  name: string;
  text: string;
  /** The library, if you already have it, so it isn't read again. */
  existing?: MaterialRecord[];
}): Promise<MaterialRecord> {
  const firestore = requireDb();
  const text = params.text.trim();
  if (!text) {
    throw new MaterialError("There's nothing to save yet. Type or paste your notes first.");
  }
  if (text.length > MATERIAL_MAX_NOTE_CHARS) {
    throw new MaterialError(
      `Notes can be up to ${MATERIAL_MAX_NOTE_CHARS.toLocaleString("en-US")} characters. Split them into two notes.`
    );
  }
  const existing = params.existing ?? (await fetchMaterials(params.uid));
  if (usedBytes(existing) + text.length > MATERIAL_TOTAL_LIMIT_BYTES) {
    throw new MaterialError(
      "Your material library is full (25 MB). Delete something you no longer need."
    );
  }

  const ref = doc(collection(firestore, "users", params.uid, "materials"));
  const now = new Date().toISOString();
  const record: MaterialRecord = {
    id: ref.id,
    course_id: params.courseId,
    deadline_ids: params.deadlineId ? [params.deadlineId] : [],
    name: cleanName(params.name, "Notes"),
    kind: "note",
    mime_type: "text/plain",
    size_bytes: text.length,
    text,
    chunk_count: 0,
    created_at: now,
    updated_at: now,
  };
  const { id: _ignored, ...stored } = record;
  void _ignored;
  const batch = writeBatch(firestore);
  batch.set(ref, stored);
  await settleWrite(batch.commit());
  return record;
}

export async function attachMaterialToItem(
  uid: string,
  materialId: string,
  deadlineId: string
): Promise<void> {
  const firestore = requireDb();
  await settleWrite(updateDoc(doc(firestore, "users", uid, "materials", materialId), {
    deadline_ids: arrayUnion(deadlineId),
    updated_at: new Date().toISOString(),
  }));
}

export async function detachMaterialFromItem(
  uid: string,
  materialId: string,
  deadlineId: string
): Promise<void> {
  const firestore = requireDb();
  await settleWrite(updateDoc(doc(firestore, "users", uid, "materials", materialId), {
    deadline_ids: arrayRemove(deadlineId),
    updated_at: new Date().toISOString(),
  }));
}

/** Deletes the material and every piece of its file. */
export async function deleteMaterial(uid: string, material: MaterialRecord): Promise<void> {
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  for (const chunkId of chunkIds(material.chunk_count)) {
    batch.delete(doc(firestore, "users", uid, "materials", material.id, "chunks", chunkId));
  }
  batch.delete(doc(firestore, "users", uid, "materials", material.id));
  await settleWrite(batch.commit());
}
