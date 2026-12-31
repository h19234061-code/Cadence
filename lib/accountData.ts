import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc, writeBatch, type DocumentReference } from "firebase/firestore";
import { db } from "@/lib/firebase";

// Everything Cadence stores for a person lives under users/{uid}/<these collections>.
const USER_COLLECTIONS = [
  "courses",
  "deadlines",
  "study_tasks",
  "weakness_logs",
  "chat_sessions",
  "settings",
  "materials",
  "study_cards",
  "test_plans",
  "classes",
  "vaultIndex",
];

const DELETE_CHUNK = 450;

/** Permanently deletes every document Cadence stores for this person. Returns how many were removed. */
export async function deleteAllUserData(uid: string): Promise<number> {
  const firestore = db;
  if (!firestore) {
    throw new Error("Cloud Firestore is not configured.");
  }

  // A prior interrupted deletion may already have installed the revocation tombstone.
  // In that case the user's remaining access is intentionally blocked and there is no data
  // left for this client to enumerate.
  const revocation = await getDoc(doc(firestore, "revokedUsers", uid));
  if (revocation.exists()) return 0;

  let removed = 0;
  const deleteRefs = async (refs: DocumentReference[]) => {
    for (let start = 0; start < refs.length; start += DELETE_CHUNK) {
      const batch = writeBatch(firestore);
      const slice = refs.slice(start, start + DELETE_CHUNK);
      for (const ref of slice) {
        batch.delete(ref);
      }
      await batch.commit();
      removed += slice.length;
    }
  };

  for (const name of USER_COLLECTIONS) {
    const snap = await getDocs(collection(firestore, "users", uid, name));

    // Saved files keep their pieces in a sub-collection, which Firestore does not delete
    // along with the parent document, so remove those first.
    if (name === "materials") {
      for (const material of snap.docs) {
        const chunks = await getDocs(collection(material.ref, "chunks"));
        await deleteRefs(chunks.docs.map((d) => d.ref));
      }
    }

    if (name === "classes") {
      for (const classDoc of snap.docs) {
        const topics = await getDocs(collection(classDoc.ref, "topics"));
        for (const topic of topics.docs) {
          const files = await getDocs(collection(topic.ref, "files"));
          await deleteRefs(files.docs.map((d) => d.ref));
        }
        await deleteRefs(topics.docs.map((d) => d.ref));
      }
    }

    await deleteRefs(snap.docs.map((d) => d.ref));
  }
  return removed;
}


/** Installs an immutable tombstone so already-issued ID tokens cannot regain access. */
export async function revokeUserAccount(uid: string): Promise<void> {
  const firestore = db;
  if (!firestore) throw new Error("Cloud Firestore is not configured.");
  const ref = doc(firestore, "revokedUsers", uid);
  const existing = await getDoc(ref);
  if (!existing.exists()) {
    await setDoc(ref, { revokedAt: serverTimestamp() });
  }
}
