import { NextResponse } from "next/server";
import { requireUser } from "@/lib/apiAuth";
import { ApiError, errorResponse } from "@/lib/apiValidation";

/** Checks the same live invitation required by every protected API route. */
export async function POST(request: Request) {
  try {
    await requireUser(request);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof ApiError) return errorResponse(err);
    console.error("Invitation check failed");
    return NextResponse.json({ error: "Couldn't check your invitation." }, { status: 500 });
  }
}
