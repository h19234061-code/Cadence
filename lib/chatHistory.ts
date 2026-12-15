import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { ChatSessionRecord } from "@/lib/firestore";

/**
 * Returns the user's most recently used tutor sessions that actually have messages.
 * Read-only: it uses the existing users/{uid}/chat_sessions documents as they are.
 */
export async function fetchRecentChatSessions(
  uid: string,
  max = 3
): Promise<ChatSessionRecord[]> {
  if (!db) return [];

  const recent = query(
    collection(db, "users", uid, "chat_sessions"),
    orderBy("updated_at", "desc"),
    limit(max * 4)
  );
  const snap = await getDocs(recent);

  return snap.docs
    .map((d) => ({
      ...(d.data() as Omit<ChatSessionRecord, "id">),
      id: d.id,
    }))
    .filter((s) => Array.isArray(s.messages_json) && s.messages_json.length > 0)
    .slice(0, max);
}
