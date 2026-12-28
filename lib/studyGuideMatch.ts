import { isStudyGuide } from "@/lib/classify";
import { relevantExcerpt } from "@/lib/excerpt";
import { setGuideExam, type CourseRecord, type DeadlineRecord } from "@/lib/firestore";
import { readGeminiKey } from "@/lib/geminiKey";
import { guideTopics, matchTopics } from "@/lib/guideTopics";
import { onceAcrossTabs } from "@/lib/lock";
import { readMissing, saveMissing, type MissingItem } from "@/lib/missingFiles";
import { pptText } from "@/lib/pptText";
import { setSyncProgress } from "@/lib/syncState";
import {
  attachMaterialToItem,
  deleteMaterial,
  fetchMaterials,
  loadMaterialFile,
  MATERIAL_MAX_NOTE_CHARS,
  saveFileMaterial,
  saveNoteMaterial,
  type MaterialRecord,
  shrinkPhoto,
} from "@/lib/materials";
import { extractPages, MAX_OFFICE_BYTES } from "@/features/vault/extract";
import { saveVaultItems } from "@/features/vault/repository";
import { suggestMaterialRole } from "@/features/vault/roles";

export { relevantExcerpt };

const DRIVE = "https://www.googleapis.com/drive/v3/files";
const AUTO = "Auto: ";
const MAX_INLINE_BYTES = 2.5 * 1024 * 1024;

export interface DriveRef {
  id: string;
  title: string;
}

export interface ClassPost {
  postId: string;
  /** The Vault source for this post's own text; coursework isn't kept there. */
  sourceId: string | null;
  title: string;
  text: string;
  files: Array<DriveRef & { postId: string }>;
  /** Has links, videos or forms, which can't be read. */
  hasOther: boolean;
}

export interface ClassFiles {
  courseName: string;
  posts: ClassPost[];
  /** Some of its Classroom posts didn't load. */
  incomplete?: boolean;
}

interface Post {
  id?: string;
  materials?: Array<{ driveFile?: { driveFile?: { id?: string; title?: string } } }>;
}

export function driveFilesOf(posts: Post[]): ClassPost["files"] {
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

export function classPost(
  postId: string,
  sourceId: string | null,
  title: string | undefined,
  text: string | undefined,
  materials: Post["materials"]
): ClassPost {
  return {
    postId,
    sourceId,
    title: (title ?? "").trim(),
    text: (text ?? "").trim(),
    files: driveFilesOf([{ id: postId, materials }]),
    hasOther: (materials ?? []).some((m) => !m.driveFile?.driveFile?.id),
  };
}

interface Content {
  text: string;
  /** Set for photos and scans, which only Gemini can read. */
  inline?: { mimeType: string; data: string };
  /** Why there's no text, in words for the student. */
  why?: string;
}

const OFFICE_TYPES: Record<string, string> = {
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/vnd.openxmlformats-officedocument.presentationml.slideshow": ".ppsx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
};

const isOldPowerPoint = (mimeType: string, name: string) =>
  mimeType === "application/vnd.ms-powerpoint" || (!officeExtension(mimeType, name) && /\.ppt$/i.test(name));

/** Whether downloading a file of this type can give any text, or a scan for Gemini. */
const canRead = (mimeType: string, name: string) =>
  Boolean(officeExtension(mimeType, name)) ||
  isOldPowerPoint(mimeType, name) ||
  mimeType === "application/pdf" ||
  /^(text|image)\//.test(mimeType);

/** The extension of a PowerPoint or Word file, or "". */
function officeExtension(mimeType: string, name: string): string {
  return OFFICE_TYPES[mimeType] ?? /\.(pptx|ppsx|docx)$/i.exec(name)?.[0].toLowerCase() ?? "";
}

function unsupported(mimeType: string): string {
  if (mimeType === "application/msword") return "old .doc format, save it as .docx or PDF";
  if (/^(video|audio)\//.test(mimeType)) return "video and audio aren't read";
  return "this file type isn't read";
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
  if (mimeType.startsWith("image/")) {
    let small = inline();
    if (!small) {
      // Phone photos are often too big to send as they are.
      try {
        const photo = await shrinkPhoto(new File([buffer], name, { type: mimeType }));
        const bytes = await photo.arrayBuffer();
        if (bytes.byteLength <= MAX_INLINE_BYTES) small = { mimeType: photo.type, data: toBase64(new Uint8Array(bytes)) };
      } catch {
        // This browser can't resize it, so it stays unread.
      }
    }
    return { text: "", inline: small, why: "it's a photo, so it has no text" };
  }
  if (isOldPowerPoint(mimeType, name)) {
    try {
      const text = pptText(buffer);
      return { text, why: text ? undefined : "no text found, it may be only pictures" };
    } catch (err) {
      return { text: "", why: err instanceof Error ? err.message : "it couldn't be opened" };
    }
  }
  const office = officeExtension(mimeType, name);
  if (!office && mimeType !== "application/pdf" && !mimeType.startsWith("text/")) {
    return { text: "", why: unsupported(mimeType) };
  }
  // The reader goes by the file's ending, which Drive titles don't always have.
  const ending = office || (mimeType.startsWith("text/") ? ".txt" : "");
  const fileName = ending && !name.toLowerCase().endsWith(ending) ? `${name}${ending}` : name;
  try {
    const pages = await extractPages(new File([buffer], fileName, { type: mimeType }), MAX_OFFICE_BYTES);
    return { text: pages.join("\n") };
  } catch (err) {
    const why = err instanceof Error ? err.message : "it couldn't be opened";
    // Gemini can't open PowerPoint or Word itself, so there's nothing to hand it.
    return { text: "", inline: office ? undefined : inline(), why };
  }
}

async function readDriveFile(
  file: DriveRef,
  token: string,
  known?: (stamp: string) => boolean
): Promise<Content & { stamp: string }> {
  const init = (ms = 20_000) => ({
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(ms),
  });
  const url = `${DRIVE}/${encodeURIComponent(file.id)}`;
  const meta = await fetch(`${url}?fields=mimeType,size,modifiedTime&supportsAllDrives=true`, init());
  if (!meta.ok) throw new Error(`Drive ${meta.status}`);
  const { mimeType = "", size, modifiedTime: stamp = "" } = (await meta.json()) as {
    mimeType?: string;
    size?: string;
    modifiedTime?: string;
  };
  if (known?.(stamp)) return { text: "", stamp };
  if (Number(size ?? 0) > MAX_OFFICE_BYTES) return { text: "", stamp, why: `over ${MAX_OFFICE_BYTES / 1024 / 1024} MB` };
  const isGoogleText =
    mimeType === "application/vnd.google-apps.document" ||
    mimeType === "application/vnd.google-apps.presentation";
  // Sheets, Forms and drawings have no plain-text download.
  if (!isGoogleText && mimeType.startsWith("application/vnd.google-apps.")) {
    return { text: "", stamp, why: "Google Sheets, Forms and drawings aren't read" };
  }
  if (!isGoogleText && !canRead(mimeType, file.title)) return { text: "", stamp, why: unsupported(mimeType) };
  const res = await fetch(
    isGoogleText ? `${url}/export?mimeType=text%2Fplain` : `${url}?alt=media&supportsAllDrives=true`,
    init(60_000)
  );
  if (!res.ok) throw new Error(`Drive ${res.status}`);
  if (isGoogleText) return { text: await res.text(), stamp };
  return { ...(await readBytes(await res.arrayBuffer(), file.title, mimeType)), stamp };
}

async function readMaterial(uid: string, material: MaterialRecord): Promise<Content> {
  if (material.kind === "note") return { text: material.text };
  const data = await loadMaterialFile(uid, material);
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return readBytes(bytes.buffer, material.name, material.mime_type);
}

const TEST_TYPES = new Set(["QUIZ", "EXAM", "FINAL"]);

/** A posted guide counts for its own entry and for the test you picked for it. */
export function guideDeadlineIds(deadlines: DeadlineRecord[], postId: string): string[] {
  const ids = deadlines
    .filter((d) => d.google_event_id === postId)
    .flatMap((d) => [d.id, ...(d.covers_deadline_id ? [d.covers_deadline_id] : [])]);
  return [...new Set(ids)].filter((id) => deadlines.some((d) => d.id === id));
}
export const GUIDE_PREFIX = `${AUTO}Study guide - `;

/**
 * Links a guide nobody has picked a test for when its class has exactly one upcoming test.
 * A test you cleared yourself is stored as null, so it stays cleared.
 */
async function linkSoleExam(uid: string, deadlines: DeadlineRecord[], postId: string, courseId: string, today: string) {
  const guide = deadlines.find((d) => d.google_event_id === postId);
  if (!guide || guide.covers_deadline_id !== undefined || TEST_TYPES.has(guide.type)) return;
  const tests = deadlines.filter(
    (d) => d.course_id === courseId && TEST_TYPES.has(d.type) && Boolean(d.due_date) && d.due_date! >= today
  );
  if (tests.length !== 1) return;
  await setGuideExam(uid, guide.id, tests[0].id);
  guide.covers_deadline_id = tests[0].id;
}

/** Saves the guide itself to each of its tests, so the tutor gets it without an upload. */
async function saveGuide(
  uid: string,
  courseId: string,
  title: string,
  content: Content,
  deadlineIds: string[],
  materials: MaterialRecord[]
): Promise<void> {
  const text = content.text.trim();
  const name = `${GUIDE_PREFIX}${title}`.slice(0, 110);
  const parts: Array<{ name: string; text: string }> = [];
  for (let at = 0; at < text.length && parts.length < 4; at += MATERIAL_MAX_NOTE_CHARS) {
    parts.push({
      name: parts.length ? `${name} (${parts.length + 1})` : name,
      text: text.slice(at, at + MATERIAL_MAX_NOTE_CHARS),
    });
  }
  // A scanned guide has no text, so keep the scan.
  const scan = parts.length === 0 ? content.inline : undefined;
  for (const part of scan ? [{ name, text: "" }] : parts) {
    let saved = materials.find((m) => m.name === part.name && m.course_id === courseId);
    // The teacher edited the guide: replace the old copy.
    if (saved && saved.kind === "note" && saved.text !== part.text.trim()) {
      await deleteMaterial(uid, saved);
      materials.splice(materials.indexOf(saved), 1);
      saved = undefined;
    }
    for (const deadlineId of deadlineIds) {
      if (saved) {
        if (saved.deadline_ids.includes(deadlineId)) continue;
        await attachMaterialToItem(uid, saved.id, deadlineId);
        saved.deadline_ids.push(deadlineId);
        continue;
      }
      const base = { uid, courseId, deadlineId, name: part.name };
      saved = scan
        ? await saveFileMaterial({
            ...base,
            mimeType: scan.mimeType,
            sizeBytes: Math.floor((scan.data.length * 3) / 4),
            dataBase64: scan.data,
          })
        : await saveNoteMaterial({ ...base, text: part.text });
      materials.push(saved);
    }
  }
}

/** Files saved together, so finished work survives a refresh. */
const BATCH = 5;

interface Verdict {
  stamp: string;
  topics: number[];
}
interface Memory {
  guides: Record<string, string[]>;
  /** Guide and test pairs already saved, so one you delete stays deleted. */
  saved?: Record<string, boolean>;
  /** Guides that could only be read in part. */
  partial?: Record<string, boolean>;
  topicsKey: string;
  verdicts: Record<string, Verdict>;
  /** Files with no text to get, so an unchanged one isn't downloaded again. */
  unreadable?: Record<string, { stamp: string; why: string; scan?: boolean }>;
  /** Text AI read from scans, so each one is only sent once. */
  scans?: Record<string, { stamp: string; text: string }>;
}
interface Unit {
  id: string;
  title: string;
  stamp: string;
  text: string;
  topics: number[];
}

function readMemory(key: string): Memory {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key) ?? "") as Memory;
    if (saved.guides && saved.verdicts) return saved;
  } catch {
    // Nothing saved yet, or unreadable: judge everything again.
  }
  return { guides: {}, topicsKey: "", verdicts: {} };
}

const courseFor = (courses: CourseRecord[], courseName: string) =>
  courses.find((c) => c.name.toLowerCase() === courseName.split(" - ")[0].trim().toLowerCase());

/**
 * Writes down, per class, everything Classroom shows that isn't saved. It starts from the
 * full file list, so a file Sync never reached is listed too.
 */
function recordMissing(uid: string, courses: CourseRecord[], classFiles: ClassFiles[], reasons: Map<string, string>) {
  const byCourse = new Map<string, ClassFiles[]>();
  for (const files of classFiles) {
    const id = courseFor(courses, files.courseName)?.id;
    if (id) byCourse.set(id, [...(byCourse.get(id) ?? []), files]);
  }
  for (const [courseId, classes] of byCourse) {
    const memory = readMemory(`cadence_match_${uid}_${courseId}`);
    const posts = classes.flatMap((c) => c.posts);
    const hasGuide = posts.some((p) => isStudyGuide(p.title)) || Object.keys({ ...memory.guides, ...memory.verdicts }).length > 0;
    const items = new Map<string, MissingItem>();
    for (const post of posts) {
      const guide = isStudyGuide(post.title);
      for (const file of post.files) {
        const why = reasons.get(file.id) ?? memory.unreadable?.[file.id]?.why;
        // A guide's own files are kept with its test, so only list the ones that failed.
        if (!why && (guide || memory.verdicts[file.id])) continue;
        items.set(file.id, {
          id: file.id,
          name: file.title,
          scan: memory.unreadable?.[file.id]?.scan,
          why: why ?? (hasGuide ? "not saved yet, tap Sync again" : "no study guide found for this class, so Sync didn't save it"),
        });
      }
      const failedGuide = reasons.get(post.postId);
      if (failedGuide) items.set(post.postId, { id: post.postId, name: post.title, why: failedGuide });
      if (post.hasOther) {
        const id = `link:${post.postId}`;
        items.set(id, {
          id,
          name: post.title || post.text.slice(0, 60) || "Class post",
          why: "has a link, video or form that Sync doesn't open",
        });
      }
    }
    saveMissing(uid, courseId, [...items.values()], classes.some((c) => c.incomplete));
  }
}

class Busy extends Error {}
/** Gemini didn't answer. The message is written for the student. */
class AiFailed extends Error {}

const SHOWN = 8;

function listNames(items: string[]): string {
  const more = items.length - SHOWN;
  return items.slice(0, SHOWN).join("; ") + (more > 0 ? `; and ${more} more` : "");
}

function whyFailed(err: unknown): string {
  const status = err instanceof Error ? /^Drive (\d+)$/.exec(err.message)?.[1] : undefined;
  if (status === "403") return "Google Drive blocked it";
  return status ? `Google Drive error ${status}` : "it couldn't be read this time";
}

const SCAN_NOTE = "(Read from a scan by AI. Check it against the original.)";

/** Sends one scan you approved to Gemini and returns its text. */
async function readScan(key: string, inline: { mimeType: string; data: string }): Promise<string> {
  const res = await fetch("/api/cards", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-gemini-key": key },
    body: JSON.stringify({ action: "read", ...inline }),
    signal: AbortSignal.timeout(65_000),
  });
  if (res.status === 429) throw new Busy();
  const data = (await res.json().catch(() => ({}))) as { text?: string };
  if (!res.ok || !data.text?.trim()) throw new AiFailed("No text came back.");
  return `${SCAN_NOTE}\n${data.text.trim()}`;
}

async function askGemini<T>(key: string, body: object): Promise<T> {
  const res = await fetch("/api/study-guide", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-gemini-key": key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(65_000),
  }).catch(() => {
    throw new AiFailed("Google's AI took too long to answer.");
  });
  if (res.status === 429) throw new Busy();
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    throw new AiFailed(error ?? `The AI request failed (${res.status}).`);
  }
  return (await res.json()) as T;
}

/**
 * Saves every readable file of a class that has a study guide to the Vault,
 * sorted by the guide's topics. Gemini is only asked about a guide whose topics can't be read
 * directly, and nothing waits on it. Returns a sentence for the sync banner.
 */
let running = false;

export async function matchStudyGuides(params: Parameters<typeof checkClassFiles>[0]): Promise<string> {
  if (running) return " Class files from your last Sync are still being checked.";
  running = true;
  try {
    let note = " Another tab is already checking your class files.";
    await onceAcrossTabs("cadence-sync", async () => {
      note = await checkClassFiles(params);
    });
    return note;
  } finally {
    running = false;
  }
}

async function checkClassFiles(params: {
  uid: string;
  token: string;
  today: string;
  courses: CourseRecord[];
  deadlines: DeadlineRecord[];
  classFiles: ClassFiles[];
}): Promise<string> {
  const { uid, token, today, courses, deadlines, classFiles } = params;
  /** File or post id to why it couldn't be read this time. */
  const reasons = new Map<string, string>();
  // Written first too, so closing the page mid-Sync still leaves an honest list.
  recordMissing(uid, courses, classFiles, reasons);
  if (!classFiles.some((c) => c.posts.length > 0)) return " Classroom returned no class posts to check.";
  const key = readGeminiKey();

  const materials = await fetchMaterials(uid);
  const notes: string[] = [];
  /** Files with no usable text, and why. */
  const skipped: Array<{ course: string; name: string; why: string }> = [];
  let blocked = false;
  let aiFailures = 0;
  /** Why Gemini stopped being asked. */
  let aiOff = "";
  /** Classes where nothing looked like a study guide. */
  const noGuide: string[] = [];

  for (const { courseName, posts } of classFiles) {
    const skip = (name: string, why: string, id?: string) => {
      skipped.push({ course: courseName, name, why });
      if (id) reasons.set(id, why);
    };
    try {
      const course = courseFor(courses, courseName);
      if (!course) {
        if (posts.some((p) => isStudyGuide(p.title))) notes.push(` ${courseName}: no matching class in Cadence.`);
        continue;
      }
      const uploaded = materials.filter(
        (m) => m.course_id === course.id && !m.name.startsWith(AUTO) && isStudyGuide(m.name)
      );
      const posted = posts.filter((p) => isStudyGuide(p.title));
      if (uploaded.length + posted.length === 0) {
        if (posts.length > 0) noGuide.push(course.name);
        continue;
      }

      const memoryKey = `cadence_match_${uid}_${course.id}`;
      const memory = readMemory(memoryKey);
      const remember = () => window.localStorage.setItem(memoryKey, JSON.stringify(memory));

      // 1. The topics of each guide.
      setSyncProgress(`${course.name}: reading the study guide…`);
      const guides: Array<{ topics: string[]; deadlineIds: string[] }> = [];
      for (const p of posted) await linkSoleExam(uid, deadlines, p.postId, course.id, today);
      const sources = [
        ...uploaded.map((m) => ({
          id: m.id,
          title: "",
          deadlineIds: m.deadline_ids,
          read: (): Promise<Content & { partial?: boolean }> => readMaterial(uid, m),
        })),
        ...posted.map((p) => ({
          id: p.postId,
          title: p.title,
          deadlineIds: guideDeadlineIds(deadlines, p.postId),
          read: async (): Promise<Content & { partial?: boolean }> => {
            const parts: string[] = [p.text];
            let inline: Content["inline"];
            // Links, videos, unreadable files and extra scans all hide topics.
            let partial = p.hasOther;
            for (const file of p.files) {
              const content = await readDriveFile(file, token);
              parts.push(content.text);
              if (!content.text.trim() && !content.inline && content.why) {
                memory.unreadable = { ...memory.unreadable, [file.id]: { stamp: content.stamp, why: content.why, scan: false } };
              }
              if (content.inline ? inline !== undefined : !content.text.trim()) partial = true;
              inline = inline ?? content.inline;
            }
            const text = parts.join("\n").trim();
            // A scanned guide has no text of its own, so send the scan.
            if (inline && text === p.text) return { text: "", inline, partial };
            return { text, partial: partial || inline !== undefined };
          },
        })),
      ];
      for (const source of sources) {
        try {
          // A guide edited in place keeps its id, so its files' dates are part of the memory key.
          let id = source.id;
          for (const file of posted.find((p) => p.postId === source.id)?.files ?? []) {
            id += (await readDriveFile(file, token, () => true)).stamp;
          }
          let loaded: (Content & { partial?: boolean }) | undefined;
          const unsaved = source.title ? source.deadlineIds.filter((d) => !memory.saved?.[`${id}|${d}`]) : [];
          if (unsaved.length > 0) {
            loaded = await source.read();
            if (loaded.text.trim() || loaded.inline) {
              await saveGuide(uid, course.id, source.title, loaded, unsaved, materials);
              memory.saved = { ...memory.saved, ...Object.fromEntries(unsaved.map((d) => [`${id}|${d}`, true])) };
              remember();
            }
          }
          if (!memory.guides[id]) {
            const content = loaded ?? (await source.read());
            let topics = guideTopics(content.text);
            if (topics.length === 0 && key && !aiOff && (content.text.trim() || content.inline)) {
              try {
                ({ topics } = await askGemini<{ topics: string[] }>(key, {
                  guide: content.inline ?? { text: content.text },
                }));
                aiFailures = 0;
              } catch (err) {
                if (err instanceof Busy) aiOff = "Gemini's limit was reached.";
                else if (!(err instanceof AiFailed)) throw err;
                else if (++aiFailures >= 2) aiOff = err.message;
                else skip(source.title || "Your uploaded study guide", `topics not read: ${err.message}`);
                if (aiOff) skip(source.title || "Your uploaded study guide", `topics not read: ${aiOff}`);
              }
            }
            if (topics.length > 0) memory.guides[id] = topics;
          }
          // A guide with no topics still gets the class files.
          guides.push({ topics: memory.guides[id] ?? [], deadlineIds: source.deadlineIds });
        } catch (err) {
          if (err instanceof Error && err.message === "Drive 403") blocked = true;
          // Only a posted guide is listed; one you uploaded is already in your files.
          skip(source.title || "Your uploaded study guide", whyFailed(err), source.title ? source.id : undefined);
          guides.push({ topics: [], deadlineIds: source.deadlineIds });
        }
      }
      const topics = guides.flatMap((g) => g.topics);
      const topicsKey = `v2:${JSON.stringify(guides)}`;
      if (memory.topicsKey !== topicsKey) {
        memory.topicsKey = topicsKey;
        memory.verdicts = {};
      }
      remember();

      // 2. Save every readable file, sorted by topic.
      const guidePosts = new Set(posted.map((p) => p.postId));
      const files = driveFilesOf(
        posts.filter((p) => !guidePosts.has(p.postId)).map((p) => ({
          id: p.postId,
          materials: p.files.map((f) => ({ driveFile: { driveFile: { id: f.id, title: f.title } } })),
        }))
      );
      const batch: Unit[] = [];
      const flush = async () => {
        if (batch.length === 0) return;
        const units = batch.splice(0);
        const saved = await saveVaultItems(
          uid,
          units.map((u) => ({
            title: u.title,
            text: u.text,
            classId: course.id,
            topic: topics[u.topics[0]] ?? "Unsorted",
            sourceType: "notes" as const,
            materialRole: suggestMaterialRole(u.title),
            visualRefs: [],
            schedule: null,
            scope: "",
            externalSourceId: `classroom-file:${u.id}`,
          }))
        );
        if (!saved.ok) throw new Error(saved.error.message);
        for (const unit of units) {
          // Remembered only once it's saved, so a failed file is tried again.
          memory.verdicts[unit.id] = { stamp: unit.stamp, topics: unit.topics };
        }
        remember();
      };

      const approved = new Set(readMissing(uid, course.id)?.approved ?? []);
      let scansBusy = false;
      for (const [index, file] of files.entries()) {
        setSyncProgress(`${course.name}: file ${index + 1} of ${files.length} (${file.title})`);
        let content: Content & { stamp: string };
        try {
          content = await readDriveFile(
            file,
            token,
            (s) => {
              if (memory.verdicts[file.id]?.stamp === s || memory.scans?.[file.id]?.stamp === s) return true;
              const old = memory.unreadable?.[file.id];
              // Entries from before scans were noticed are read once more.
              return old?.stamp === s && old.scan !== undefined && !(old.scan && approved.has(file.id));
            }
          );
        } catch (err) {
          // An expired sign-in would fail every remaining file, so stop and say so.
          if (err instanceof Error && err.message === "Drive 401") {
            await flush();
            throw new Error("Your Google sign-in expired.");
          }
          if (err instanceof Error && err.message === "Drive 403") blocked = true;
          delete memory.verdicts[file.id];
          skip(file.title, whyFailed(err), file.id);
          continue;
        }
        if (memory.verdicts[file.id]?.stamp === content.stamp) continue;
        const known = memory.unreadable?.[file.id];
        const scanned = memory.scans?.[file.id]?.stamp === content.stamp ? memory.scans[file.id].text : "";
        if (!scanned && known?.stamp === content.stamp && known.scan !== undefined && !(known.scan && approved.has(file.id))) {
          skip(file.title, known.why, file.id);
          continue;
        }
        delete memory.verdicts[file.id];
        let text = scanned || content.text.trim();
        if (!text && content.inline && approved.has(file.id) && key && !scansBusy) {
          try {
            setSyncProgress(`${course.name}: AI is reading ${file.title}`);
            text = (await readScan(key, content.inline)).slice(0, 12_000);
            memory.scans = { ...memory.scans, [file.id]: { stamp: content.stamp, text } };
            delete memory.unreadable?.[file.id];
            remember();
          } catch (err) {
            scansBusy = err instanceof Busy;
          }
        }
        if (!text) {
          const why = content.why ?? "no text found";
          skip(file.title, why, file.id);
          // A timeout may work next time.
          if (!/timed out/i.test(why)) {
            memory.unreadable = { ...memory.unreadable, [file.id]: { stamp: content.stamp, why, scan: Boolean(content.inline) } };
          }
          continue;
        }
        batch.push({ id: file.id, title: file.title, stamp: content.stamp, text, topics: matchTopics(file.title, text, topics) });
        if (batch.length === BATCH) await flush();
      }
      await flush();
      remember();

      const saved = files.flatMap((f) => memory.verdicts[f.id] ?? []);
      const unsorted = saved.filter((v) => v.topics.length === 0).length;
      const links = posts.filter((p) => p.hasOther).length;
      notes.push(
        ` ${course.name}: ${topics.length} topics${topics.length > 0 && topics.length <= 10 ? ` (${topics.join("; ")})` : ""}, ${saved.length} of ${files.length} files saved` +
          (unsorted > 0 ? ` (${unsorted} unsorted)` : "") +
          (links > 0 ? `; ${links} posts have links or videos that aren't opened.` : ".")
      );
      const covered = new Set(saved.flatMap((v) => v.topics));
      const missing = topics.filter((_, i) => !covered.has(i));
      if (missing.length > 0) notes.push(` ${course.name}: nothing sorted under ${missing.slice(0, 5).join(", ")}.`);
    } catch (err) {
      const why = err instanceof Error ? ` ${err.message}` : "";
      notes.push(` ${courseName}: stopped early, so sync again to continue.${why}`);
    }
  }
  setSyncProgress("");
  recordMissing(uid, courses, classFiles, reasons);

  const groups = new Map<string, string[]>();
  for (const { course, name, why } of skipped) {
    const group = `${course} skipped (${why})`;
    groups.set(group, [...(groups.get(group) ?? []), name]);
  }

  return [
    ...notes,
    aiOff ? ` Gemini wasn't available (${aiOff}) Your files were still checked.` : "",
    noGuide.length > 0 ? ` No study guide found in: ${listNames(noGuide)}.` : "",
    blocked ? " Some Drive files were blocked: allow Drive access and check the Drive API is on." : "",
    ...Array.from(groups, ([group, names]) => ` ${group}, ${names.length}: ${listNames(names)}.`),
    " Class file check finished.",
  ].join("");
}
