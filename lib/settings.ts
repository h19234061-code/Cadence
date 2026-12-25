import { arrayRemove, arrayUnion, doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { settleWrite } from "@/lib/settleWrite";
import type { StudyProfileId } from "@/lib/scheduler";

/**
 * Sync preferences live in one small document: users/{uid}/settings/sync_preferences.
 * It is a new, separate document, so none of your existing data changes.
 */
export interface ClassroomClass {
  id: string;
  name: string;
}

export interface SyncPreferences {
  /** Active Classroom classes seen by the last sync, so Settings can list them. */
  classroom_classes: ClassroomClass[];
  ignored_class_ids: string[];
  ignore_keywords: string[];
  ignored_event_ids: string[];
}

const EMPTY: SyncPreferences = {
  classroom_classes: [],
  ignored_class_ids: [],
  ignore_keywords: [],
  ignored_event_ids: [],
};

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
    classroom_classes: Array.isArray(data.classroom_classes) ? data.classroom_classes : [],
    ignored_class_ids: Array.isArray(data.ignored_class_ids) ? data.ignored_class_ids : [],
    ignore_keywords: Array.isArray(data.ignore_keywords) ? data.ignore_keywords : [],
    ignored_event_ids: Array.isArray(data.ignored_event_ids) ? data.ignored_event_ids : [],
  };
}

export async function saveIgnoreKeywords(uid: string, keywords: string[]): Promise<void> {
  await settleWrite(setDoc(prefsRef(uid), { ignore_keywords: keywords }, { merge: true }));
}

export async function saveClassroomClasses(uid: string, classes: ClassroomClass[]): Promise<void> {
  await settleWrite(setDoc(prefsRef(uid), { classroom_classes: classes }, { merge: true }));
}

export async function setClassIgnored(uid: string, classId: string, ignored: boolean): Promise<void> {
  const change = ignored ? arrayUnion(classId) : arrayRemove(classId);
  await settleWrite(setDoc(prefsRef(uid), { ignored_class_ids: change }, { merge: true }));
}

export async function addIgnoredEventIds(uid: string, ids: string[]): Promise<void> {
  const clean = Array.from(new Set(ids.filter(Boolean)));
  if (clean.length === 0) return;
  await settleWrite(setDoc(prefsRef(uid), { ignored_event_ids: arrayUnion(...clean) }, { merge: true }));
}

export async function clearIgnoredEventIds(uid: string): Promise<void> {
  await settleWrite(setDoc(prefsRef(uid), { ignored_event_ids: [] }, { merge: true }));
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

/** How much studying the plan asks for. Stored in its own small document. */
function profileRef(uid: string) {
  if (!db) {
    throw new Error("Cloud Firestore is not configured.");
  }
  return doc(db, "users", uid, "settings", "study_profile");
}

export async function fetchStudyProfileId(uid: string): Promise<StudyProfileId | null> {
  if (!db) return null;
  const snap = await getDoc(profileRef(uid));
  if (!snap.exists()) return null;
  const value = (snap.data() as { profile?: unknown }).profile;
  return value === "standard" || value === "college" || value === "intense" ? value : null;
}

export async function saveStudyProfileId(uid: string, id: StudyProfileId): Promise<void> {
  await settleWrite(setDoc(profileRef(uid), { profile: id }, { merge: true }));
}
