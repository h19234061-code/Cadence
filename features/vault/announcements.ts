export interface Announcement {
  id: string;
  courseId: string;
  title: string;
  text: string;
  updateTime: string;
}

export interface AnnouncementResult {
  status: "ok" | "scope_missing" | "error";
  items: Announcement[];
  /** Every announcement with its attachments, for study guide matching. */
  all?: Array<Announcement & { materials: Attached[] }>;
}

export interface Attached {
  driveFile?: { driveFile?: { id?: string; title?: string } };
}

export const ANNOUNCEMENTS_SCOPE = "https://www.googleapis.com/auth/classroom.announcements.readonly";

const RELEVANT = /\b(exams?|mid[\s-]?terms?|finals?|quiz(zes)?|tests?|study guide|syllabus|rubrics?|mark(ing)? schemes?|revision|past papers?)\b/i;
const MAX_PAGES = 10;

export function cleanTitle(text: string): string {
  const firstLine = text.split("\n").find((l) => /[\p{L}\p{N}]/u.test(l)) ?? "";
  return firstLine.replace(/^[^\p{L}\p{N}]+/u, "").trim().slice(0, 120);
}

export const isRelevant = (text: string): boolean => RELEVANT.test(text);

interface Page {
  announcements?: Array<{ id?: string; text?: string; updateTime?: string; materials?: Attached[] }>;
  nextPageToken?: string;
}

/** Never throws, so a missing permission cannot break the coursework sync. */
export async function fetchAnnouncements(
  courseId: string,
  token: string,
  request: typeof fetch = fetch
): Promise<AnnouncementResult> {
  const items: Announcement[] = [];
  const all: NonNullable<AnnouncementResult["all"]> = [];
  let pageToken = "";
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams({ pageSize: "50", announcementStates: "PUBLISHED" });
      if (pageToken) query.set("pageToken", pageToken);
      const res = await request(
        `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(courseId)}/announcements?${query}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) return { status: res.status === 403 ? "scope_missing" : "error", items, all };
      const data = (await res.json()) as Page;
      for (const a of data.announcements ?? []) {
        if (!a.id) continue;
        const text = a.text ?? "";
        all.push({ id: a.id, courseId, title: cleanTitle(text), text, updateTime: a.updateTime ?? "", materials: a.materials ?? [] });
        if (!a.text || !isRelevant(a.text)) continue;
        items.push({ id: a.id, courseId, title: cleanTitle(a.text), text: a.text, updateTime: a.updateTime ?? "" });
      }
      pageToken = data.nextPageToken ?? "";
      if (!pageToken) break;
    }
  } catch {
    return { status: "error", items, all };
  }
  return { status: "ok", all, items: items.sort((a, b) => a.updateTime.localeCompare(b.updateTime)) };
}
