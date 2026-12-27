import { collection, deleteDoc, doc, getDocs, query, setDoc, where, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { CardContent, StudyCard } from "@/lib/cards";

function cards(uid: string) {
  if (!db) throw new Error("Cloud Firestore is not configured.");
  return collection(db, "users", uid, "study_cards");
}

export async function fetchCards(uid: string, courseId: string): Promise<StudyCard[]> {
  const snap = await getDocs(query(cards(uid), where("course_id", "==", courseId)));
  return snap.docs.map((d) => ({ ...(d.data() as Omit<StudyCard, "id">), id: d.id }));
}

export async function addCards(uid: string, courseId: string, list: CardContent[], today: string) {
  const base = cards(uid);
  const batch = writeBatch(base.firestore);
  const added = list.map((content): StudyCard => {
    const ref = doc(base);
    const data = { ...content, course_id: courseId, interval_days: 0, due: today, last: null };
    batch.set(ref, data);
    return { ...data, id: ref.id };
  });
  await batch.commit();
  return added;
}

export async function saveCard(uid: string, { id, ...data }: StudyCard) {
  await setDoc(doc(cards(uid), id), data);
}

export async function deleteCard(uid: string, id: string) {
  await deleteDoc(doc(cards(uid), id));
}
