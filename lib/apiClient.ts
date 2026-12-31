/** Browser side: every call to this app's AI routes carries the signed-in student's ID token. */
import { auth } from "@/lib/firebase";

export async function aiFetch(
  url: `/api/${string}`,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal?: AbortSignal }
): Promise<Response> {
  // Firebase renews an expired token itself. With none, the server answers "sign in again".
  let token: string | undefined;
  try {
    token = await auth?.currentUser?.getIdToken();
  } catch {
    // Offline or signed out.
  }
  return fetch(url, {
    ...init,
    headers: token ? { ...init.headers, Authorization: `Bearer ${token}` } : init.headers,
  });
}
