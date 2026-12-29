import { useMemo, useSyncExternalStore } from "react";

/**
 * Class material that Sync didn't save. Kept on this device (localStorage), next to
 * Sync's own memory of the files, so it adds nothing to Firestore.
 */
export interface MissingItem {
  /** The Drive file id, or "link:<post id>" for a post's links, videos and forms. */
  id: string;
  name: string;
  why: string;
  /** A photo or scanned PDF small enough for AI to read, if you say so. */
  scan?: boolean;
}

export interface MissingRecord {
  /** When Sync wrote it. */
  at: string;
  /** Some Classroom posts didn't load, so there may be more. */
  incomplete: boolean;
  items: MissingItem[];
  /** Ids you added yourself or don't need. */
  hidden: string[];
  /** Scans you said AI may read at the next Sync. */
  approved: string[];
}

const EVENT = "cadence-missing-change";
const keyFor = (uid: string, courseId: string) => `cadence_missing_${uid}_${courseId}`;

function raw(uid: string, courseId: string): string {
  try {
    return window.localStorage.getItem(keyFor(uid, courseId)) ?? "";
  } catch {
    return "";
  }
}

function parse(text: string): MissingRecord | null {
  try {
    const data = JSON.parse(text) as Partial<MissingRecord>;
    if (!data.items || !data.at) return null;
    return { at: data.at, incomplete: Boolean(data.incomplete), items: data.items, hidden: data.hidden ?? [], approved: data.approved ?? [] };
  } catch {
    return null;
  }
}

function write(uid: string, courseId: string, record: MissingRecord) {
  try {
    window.localStorage.setItem(keyFor(uid, courseId), JSON.stringify(record));
  } catch {
    // Storage is blocked or full; the Sync banner still says how many were skipped.
    return;
  }
  window.dispatchEvent(new Event(EVENT));
}

export const readMissing = (uid: string, courseId: string) => parse(raw(uid, courseId));

/** Replaces the list. After a partial load, older entries are kept. */
export function saveMissing(uid: string, courseId: string, items: MissingItem[], incomplete: boolean) {
  const old = readMissing(uid, courseId);
  const ids = new Set(items.map((i) => i.id));
  const kept = incomplete ? (old?.items.filter((i) => !ids.has(i.id)) ?? []) : [];
  write(uid, courseId, { at: new Date().toISOString(), incomplete, items: [...items, ...kept], hidden: old?.hidden ?? [], approved: old?.approved ?? [] });
}

export function setHidden(uid: string, courseId: string, hidden: string[]) {
  const record = readMissing(uid, courseId);
  if (record) write(uid, courseId, { ...record, hidden });
}

export function approveScan(uid: string, courseId: string, id: string) {
  const record = readMissing(uid, courseId);
  if (record) write(uid, courseId, { ...record, approved: [...new Set([...record.approved, id])] });
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

export function useMissing(uid: string, courseId: string): MissingRecord | null {
  const text = useSyncExternalStore(subscribe, () => raw(uid, courseId), () => "");
  return useMemo(() => parse(text), [text]);
}
