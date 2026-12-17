import { collection, getDocs, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";

// Everything Cadence stores for a person lives under users/{uid}/<these collections>.
const USER_COLLECTIONS = [
  "courses",
  "deadlines",
  "study_tasks",
  "weakness_logs",
  "chat_sessions",
  "settings",
];

const DELETE_CHUNK = 450;

/** Permanently deletes every document Cadence stores for this person. Returns how many were removed. */
export async function deleteAllUserData(uid: string): Promise<number> {
  const firestore = db;
  if (!firestore) {
    throw new Error("Cloud Firestore is not configured.");
  }

  let removed = 0;
  for (const name of USER_COLLECTIONS) {
    const snap = await getDocs(collection(firestore, "users", uid, name));
    for (let start = 0; start < snap.docs.length; start += DELETE_CHUNK) {
      const batch = writeBatch(firestore);
      const slice = snap.docs.slice(start, start + DELETE_CHUNK);
      for (const d of slice) {
        batch.delete(d.ref);
      }
      await batch.commit();
      removed += slice.length;
    }
  }
  return removed;
}
