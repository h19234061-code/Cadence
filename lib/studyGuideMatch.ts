import { isStudyGuide } from "@/lib/classify";
import { relevantExcerpt } from "@/lib/excerpt";
import { setGuideExam, type CourseRecord, type DeadlineRecord } from "@/lib/firestore";
import { readGeminiKey } from "@/lib/geminiKey";
import {
  attachMaterialToItem,
  deleteMaterial,
  fetchMaterials,
  loadMaterialFile,
  MATERIAL_MAX_NOTE_CHARS,
  saveFileMaterial,
  saveNoteMaterial,
  type MaterialRecord,
} from "@/lib/materials";
import { extractPages, MAX_FILE_BYTES, MAX_OFFICE_BYTES } from "@/features/vault/extract";
import { deletedSources, saveVaultItems, setUnrelated } from "@/features/vault/repository";
import { suggestMaterialRole } from "@/features/vault/roles";

export { relevantExcerpt };

const DRIVE = "https://www.googleapis.com/drive/v3/files";
const AUTO = "Auto: ";
/** The chat route sends 20,000 characters of notes, shared by every saved file. */
const NOTE_CHARS = 4_800;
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

/** The extension of a PowerPoint or Word file, or "". */
function officeExtension(mimeType: string, name: string): string {
  return OFFICE_TYPES[mimeType] ?? /\.(pptx|ppsx|docx)$/i.exec(name)?.[0].toLowerCase() ?? "";
}

function unsupported(mimeType: string): string {
  if (mimeType === "application/vnd.ms-powerpoint") return "old .ppt format, save it as .pptx or PDF";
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
  if (mimeType.startsWith("image/")) return { text: "", inline: inline(), why: "photos aren't read yet" };
  const office = officeExtension(mimeType, name);
  if (!office && mimeType !== "application/pdf" && !mimeType.startsWith("text/")) {
    return { text: "", why: unsupported(mimeType) };
  }
  // The reader goes by the file's ending, which Drive titles don't always have.
  const ending = office || (mimeType.startsWith("text/") ? ".txt" : "");
  const fileName = ending && !name.toLowerCase().endsWith(ending) ? `${name}${ending}` : name;
  try {
    const pages = await extractPages(new File([buffer], fileName, { type: mimeType }));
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
  const limit = officeExtension(mimeType, file.title) ? MAX_OFFICE_BYTES : MAX_FILE_BYTES;
  if (Number(size ?? 0) > limit) return { text: "", stamp, why: `over ${limit / 1024 / 1024} MB` };
  const isGoogleText =
    mimeType === "application/vnd.google-apps.document" ||
    mimeType === "application/vnd.google-apps.presentation";
  // Sheets, Forms and drawings have no plain-text download.
  if (!isGoogleText && mimeType.startsWith("application/vnd.google-apps.")) {
    return { text: "", stamp, why: "Google Sheets, Forms and drawings aren't read" };
  }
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

const BATCH = 8;
/** New items judged per sync, to stay inside a free Gemini quota. The rest wait for the next one. */
const PER_SYNC = 48;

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
}
interface Unit {
  id: string;
  title: string;
  stamp: string;
  text: string;
  file: boolean;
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

class Busy extends Error {}
/** Gemini didn't answer. The message is written for the student. */
class AiFailed extends Error {}
/** It failed twice in a row, so asking again would only waste time. */
class AiDown extends Error {}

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
 * Takes the topics of every study guide in a class, judges each readable file and post against
 * them, saves matching files for the tutor and Vault, and moves synced items that match nothing
 * to the Vault's Removed list. Returns a sentence for the sync banner.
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
  if (!classFiles.some((c) => c.posts.length > 0)) return " Classroom returned no class posts to check.";
  const key = readGeminiKey();
  if (!key) return " Add your Gemini key in Settings to match study guides.";

  const materials = await fetchMaterials(uid);
  const notes: string[] = [];
  let budget = PER_SYNC;
  let added = 0;
  /** Files with no usable text, and why. */
  const skipped = new Map<string, string>();
  /** Files that were read but fit none of the topics. */
  const unmatched = new Set<string>();
  let waiting = false;
  let blocked = false;
  let aiFailures = 0;
  /** Classes where nothing looked like a study guide. */
  const noGuide: string[] = [];

  for (const { courseName, posts } of classFiles) {
    try {
      const course = courses.find((c) => c.name.toLowerCase() === courseName.split(" - ")[0].trim().toLowerCase());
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
      const guides: Array<{ topics: string[]; deadlineIds: string[] }> = [];
      let allGuidesRead = true;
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
            if (content.text.trim() || content.inline) {
              const { topics } = await askGemini<{ topics: string[] }>(key, {
                guide: content.inline ?? { text: content.text },
              });
              aiFailures = 0;
              if (topics.length > 0) {
                memory.guides[id] = topics;
                memory.partial = { ...memory.partial, [id]: Boolean(content.partial) };
              }
            }
          }
          if (memory.guides[id]) guides.push({ topics: memory.guides[id], deadlineIds: source.deadlineIds });
          if (!memory.guides[id] || memory.partial?.[id]) allGuidesRead = false;
        } catch (err) {
          if (err instanceof Busy) throw err;
          if (err instanceof Error && err.message === "Drive 403") blocked = true;
          allGuidesRead = false;
          const why = err instanceof AiFailed ? err.message : whyFailed(err);
          skipped.set(source.title || "Your uploaded study guide", why);
          if (err instanceof AiFailed && ++aiFailures >= 2) throw new AiDown(why);
        }
      }
      const topics = guides.flatMap((g) => g.topics);
      if (topics.length === 0) {
        notes.push(` ${course.name}: found the study guide but got no topics from it.`);
        continue;
      }
      const topicsKey = JSON.stringify(guides);
      if (memory.topicsKey !== topicsKey) {
        memory.topicsKey = topicsKey;
        memory.verdicts = {};
      }
      remember();

      // 2. Judge everything new or changed, a few items at a time.
      const guidePosts = new Set(posted.map((p) => p.postId));
      const files = driveFilesOf(
        posts.filter((p) => !guidePosts.has(p.postId)).map((p) => ({
          id: p.postId,
          materials: p.files.map((f) => ({ driveFile: { driveFile: { id: f.id, title: f.title } } })),
        }))
      );
      const links = posts.filter((p) => p.hasOther).length;
      notes.push(
        ` ${course.name}: ${topics.length} topics, ${posts.length} posts, ${files.length} attached files to check` +
          (links > 0 ? `, ${links} posts with links or videos that aren't opened.` : ".")
      );
      const batch: Unit[] = [];
      const judge = async () => {
        if (batch.length === 0) return;
        const units = batch.splice(0);
        const { matches } = await askGemini<{ matches: Array<{ id?: string; topics?: number[] }> }>(key, {
          topics,
          items: units.map((u) => ({ id: u.id, title: u.title, excerpt: relevantExcerpt(u.text, topics, 2400) })),
        });
        const drafts: Unit[] = [];
        for (const unit of units) {
          const found = matches.find((m) => m.id === unit.id)?.topics;
          if (!Array.isArray(found)) continue; // no verdict, so ask again next sync
          const hits = found.filter((t) => Number.isInteger(t) && t >= 0 && t < topics.length);
          memory.verdicts[unit.id] = { stamp: unit.stamp, topics: hits };
          if (unit.file && hits.length > 0) drafts.push(unit);
        }
        if (drafts.length > 0) {
          const saved = await saveVaultItems(
            uid,
            drafts.map((u) => ({
              title: u.title,
              text: u.text,
              classId: course.id,
              topic: u.title,
              sourceType: "notes" as const,
              materialRole: suggestMaterialRole(u.title),
              visualRefs: [],
              schedule: null,
              scope: "",
              externalSourceId: `classroom-file:${u.id}`,
            }))
          );
          if (!saved.ok) throw new Error(saved.error.message);
          const deleted = await deletedSources(uid);
          if (!deleted.ok) throw new Error(deleted.error.message);
          for (const unit of drafts) {
            if (deleted.value.has(`classroom-file:${unit.id}`)) continue;
            let start = 0;
            for (const guide of guides) {
              const own = memory.verdicts[unit.id].topics.some((t) => t >= start && t < start + guide.topics.length);
              start += guide.topics.length;
              if (!own) continue;
              for (const deadlineId of guide.deadlineIds) {
                const name = `${AUTO}${unit.title}`.slice(0, 120);
                if (materials.some((m) => m.name === name && m.deadline_ids.includes(deadlineId))) continue;
                materials.push(
                  await saveNoteMaterial({
                    uid,
                    courseId: course.id,
                    deadlineId,
                    name,
                    text: relevantExcerpt(unit.text, guide.topics, NOTE_CHARS),
                  })
                );
                added += 1;
              }
            }
          }
        }
        remember();
      };
      const queue = async (unit: Unit) => {
        budget -= 1;
        batch.push(unit);
        if (batch.length === BATCH) await judge();
      };

      for (const post of posts) {
        if (guidePosts.has(post.postId) || !post.sourceId) continue;
        const stamp = `${post.title.length}:${post.text.length}`;
        if (memory.verdicts[post.postId]?.stamp === stamp) continue;
        if (budget <= 0) waiting = true;
        else await queue({ id: post.postId, title: post.title, stamp, text: `${post.title}\n${post.text}`, file: false });
      }
      for (const file of files) {
        if (budget <= 0) {
          waiting = true;
          break;
        }
        let content: Content & { stamp: string };
        try {
          content = await readDriveFile(file, token, (s) => memory.verdicts[file.id]?.stamp === s);
        } catch (err) {
          if (err instanceof Error && err.message === "Drive 403") blocked = true;
          delete memory.verdicts[file.id];
          skipped.set(file.title, whyFailed(err));
          continue;
        }
        if (memory.verdicts[file.id]?.stamp === content.stamp) continue;
        delete memory.verdicts[file.id];
        if (!content.text.trim()) skipped.set(file.title, content.why ?? "no text found");
        else await queue({ id: file.id, title: file.title, stamp: content.stamp, text: content.text.trim(), file: true });
      }
      await judge();
      for (const file of files) {
        if (memory.verdicts[file.id]?.topics.length === 0) unmatched.add(file.title);
      }

      const covered = new Set(Object.values(memory.verdicts).flatMap((v) => v.topics));
      const missing = topics.filter((_, i) => !covered.has(i));
      if (!waiting && missing.length > 0) notes.push(` ${course.name}: nothing found for ${missing.slice(0, 5).join(", ")}.`);

      // 3. Remove only when every guide was read and no upcoming test is without one.
      const bare = deadlines.find(
        (d) =>
          d.course_id === course.id &&
          TEST_TYPES.has(d.type) &&
          (!d.due_date || d.due_date >= today) &&
          !guides.some((g) => g.deadlineIds.includes(d.id))
      );
      if (bare) notes.push(` ${course.name}: nothing removed until "${bare.title}" has a study guide.`);

      const verdictOf = (id: string) => memory.verdicts[id]?.topics;
      const changes = new Map<string, boolean>();
      const note = (source: string, ids: string[], unknown: boolean) => {
        if (ids.some((id) => (verdictOf(id)?.length ?? 0) > 0)) changes.set(source, false);
        else if (!bare && allGuidesRead && !unknown && ids.every((id) => verdictOf(id))) changes.set(source, true);
      };
      for (const post of posts) {
        if (guidePosts.has(post.postId) || !post.sourceId) continue;
        note(post.sourceId, [post.postId, ...post.files.map((f) => f.id)], post.hasOther);
      }
      for (const file of files) note(`classroom-file:${file.id}`, [file.id], false);
      const moved = await setUnrelated(uid, changes);
      if (moved.ok && moved.value > 0) notes.push(` ${moved.value} unrelated item(s) moved to the Vault's Removed list.`);
    } catch (err) {
      if (err instanceof Busy) {
        notes.push(" Gemini's limit was reached: sync again later to continue matching.");
        break;
      }
      if (err instanceof AiDown) {
        notes.push(` Matching stopped: ${err.message} Sync again later.`);
        break;
      }
      notes.push(` ${courseName}: matching stopped early, so sync again to continue.`);
    }
  }

  return [
    added > 0 ? ` Added ${added} class file(s) to the tutor's material.` : "",
    ...notes,
    noGuide.length > 0 ? ` No study guide found in: ${listNames(noGuide)}.` : "",
    blocked ? " Some Drive files were blocked: allow Drive access and check the Drive API is on." : "",
    skipped.size > 0
      ? ` Skipped ${skipped.size} file(s): ${listNames(Array.from(skipped, ([name, why]) => `${name} (${why})`))}.`
      : "",
    unmatched.size > 0 ? ` Read, but not matched to your topics: ${listNames([...unmatched])}.` : "",
    waiting ? " More items are waiting: sync again to continue." : "",
    " Class file check finished.",
  ].join("");
}
