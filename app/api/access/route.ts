import { NextResponse } from "next/server";
import { requireUser } from "@/lib/apiAuth";
import { ApiError, errorResponse } from "@/lib/apiValidation";

/**
 * May this signed-in person use Cadence? They must be on both lists: ALLOWED_EMAILS here,
 * and the invites collection that firestore.rules check. Saying which one is missing saves
 * an invited friend from a screen full of permission errors.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const invite = await fetch(
      `https://firestore.googleapis.com/v1/projects/${user.projectId}/databases/(default)/documents/invites/${encodeURIComponent(user.email)}`,
      { headers: { Authorization: `Bearer ${user.token}` }, cache: "no-store", signal: AbortSignal.timeout(8_000) }
    ).catch(() => null);
    if (invite?.status === 404) {
      throw new ApiError(403, "Your invitation isn't finished: the owner still needs to add you to the database list.", "NOT_INVITED");
    }
    if (!invite?.ok) {
      // 403 here means the current rules aren't published.
      console.error("Invitation check failed. Are the current firestore.rules published?", invite?.status ?? "no answer");
      throw new ApiError(503, "Couldn't check your invitation just now. Try again shortly.", invite?.status === 403 ? "NOT_CONFIGURED" : "AUTH_UNAVAILABLE");
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof ApiError) return errorResponse(err);
    console.error("Invitation check failed");
    return NextResponse.json({ error: "Couldn't check your invitation." }, { status: 500 });
  }
}
