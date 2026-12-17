import { arrayUnion, doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";

/**
 * Sync preferences live in one small document: users/{uid}/settings/sync_preferences.
 * It is a new, separate document, so none of your existing data changes.
 */
export interface SyncPreferences {
  ignore_keywords: string[];
  ignored_event_ids: string[];
}

const EMPTY: SyncPreferences = { ignore_keywords: [], ignored_event_ids: [] };

function prefsRef(uid: string) {
  if (!db) {
    throw new Error("Cloud Firestore is not configured.");
  }
  return doc(db, "users", uid, "settings", "sync_preferences");
}

export async function fetchSyncPreferences(uid: string): Promise<SyncPreferences> {
  if (!db) return EMPTY;
  const snap = await getDoc(prefsRef(uid));
  if (!snap.exists()) return EMPTY;
  const data = snap.data() as Partial<SyncPreferences>;
  return {
    ignore_keywords: Array.isArray(data.ignore_keywords) ? data.ignore_keywords : [],
    ignored_event_ids: Array.isArray(data.ignored_event_ids) ? data.ignored_event_ids : [],
  };
}

export async function saveIgnoreKeywords(uid: string, keywords: string[]): Promise<void> {
  await setDoc(prefsRef(uid), { ignore_keywords: keywords }, { merge: true });
}

export async function addIgnoredEventIds(uid: string, ids: string[]): Promise<void> {
  const clean = Array.from(new Set(ids.filter(Boolean)));
  if (clean.length === 0) return;
  await setDoc(prefsRef(uid), { ignored_event_ids: arrayUnion(...clean) }, { merge: true });
}

export async function clearIgnoredEventIds(uid: string): Promise<void> {
  await setDoc(prefsRef(uid), { ignored_event_ids: [] }, { merge: true });
}

/**
 * The IDs to remember when someone deletes an imported deadline, so Sync doesn't add it back.
 * Repeating Google Calendar events end in an underscore and a date; we also remember the
 * series ID so the whole repeating event stays ignored.
 */
export function eventIdsToIgnore(googleEventId: string): string[] {
  const ids = [googleEventId];
  const match = /^([a-v0-9]+)_\d{8}(T\d{6}Z)?$/.exec(googleEventId);
  if (match) ids.push(match[1]);
  return ids;
}
