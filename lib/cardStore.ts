import { collection, deleteDoc, doc, getDocs, getDocsFromCache, query, setDoc, where, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { settleWrite } from "@/lib/settleWrite";
import type { CardContent, StudyCard } from "@/lib/cards";
import type { Swap } from "@/lib/remake";

function cards(uid: string) {
  if (!db) throw new Error("Cloud Firestore is not configured.");
  return collection(db, "users", uid, "study_cards");
}

/** `cached` reads this device's saved copy, without waiting for the network. */
export async function fetchCards(uid: string, courseId: string, cached = false): Promise<StudyCard[]> {
  const snap = await (cached ? getDocsFromCache : getDocs)(query(cards(uid), where("course_id", "==", courseId)));
  return snap.docs.map((d) => ({ ...(d.data() as Omit<StudyCard, "id">), id: d.id }));
}

export async function addCards(uid: string, courseId: string, list: CardContent[], today: string, sourceId?: string) {
  const base = cards(uid);
  const batch = writeBatch(base.firestore);
  const added = list.map((content): StudyCard => {
    const ref = doc(base);
    const source = sourceId ? { source_id: sourceId } : {};
    const data = { ...content, ...source, course_id: courseId, interval_days: 0, due: today, last: null };
    batch.set(ref, data);
    return { ...data, id: ref.id };
  });
  await settleWrite(batch.commit());
  return added;
}

/** Old cards out and new ones in, all at once, so a lost connection can't leave half. */
export async function swapCards(uid: string, courseId: string, swap: Swap, today: string, sourceId: string) {
  const base = cards(uid);
  const batch = writeBatch(base.firestore);
  const added = swap.fresh.map((content): StudyCard => {
    const ref = doc(base);
    const data = { ...content, source_id: sourceId, course_id: courseId, interval_days: 0, due: today, last: null };
    batch.set(ref, data);
    return { ...data, id: ref.id };
  });
  for (const { id, ...data } of swap.updated) batch.set(doc(base, id), data);
  for (const id of swap.removed) batch.delete(doc(base, id));
  await settleWrite(batch.commit());
  return added;
}

export async function saveCard(uid: string, { id, ...data }: StudyCard) {
  await settleWrite(setDoc(doc(cards(uid), id), data));
}

export async function deleteCard(uid: string, id: string) {
  await settleWrite(deleteDoc(doc(cards(uid), id)));
}
