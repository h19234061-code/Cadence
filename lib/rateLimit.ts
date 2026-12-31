/**
 * Server only. A per-person counter kept in Firestore, so every server instance sees the
 * same numbers. It is written with the caller's own token; firestore.rules only let it go
 * up until its window has passed, so a student can't reset their own limit.
 * Counting is Firestore's own atomic increment, so requests that arrive together can't
 * overwrite each other. Only starting a window needs to win a race.
 */
import { ApiError } from "@/lib/apiValidation";
import type { ApiUser } from "@/lib/apiAuth";

export type Bucket = "study" | "generate";

/**
 * Change `limit` here and redeploy. `windowSeconds` is also written in firestore.rules:
 * change both together and publish the rules.
 */
export const RATE_LIMITS: Record<Bucket, { limit: number; windowSeconds: number }> = {
  // Tutor messages, marking an answer, explaining a card.
  study: { limit: 120, windowSeconds: 10 * 60 },
  // Making cards, reading scans, sorting files, writing drills.
  generate: { limit: 60, windowSeconds: 60 * 60 },
};

const unavailable = () =>
  new ApiError(503, "Couldn't check your usage limit just now. Try again shortly.", "LIMIT_UNAVAILABLE");

interface StoredCounter {
  updateTime: string;
  fields?: { count?: { integerValue?: string }; windowStart?: { timestampValue?: string } };
}

export async function takeRateLimit(user: ApiUser, bucket: Bucket): Promise<void> {
  const { limit, windowSeconds } = RATE_LIMITS[bucket];
  const database = `projects/${user.projectId}/databases/(default)`;
  const name = `${database}/documents/rateLimits/${user.uid}/buckets/${bucket}`;
  const api = "https://firestore.googleapis.com/v1";
  const headers = { Authorization: `Bearer ${user.token}`, "Content-Type": "application/json" };
  const options = () => ({ headers, cache: "no-store" as const, signal: AbortSignal.timeout(8_000) });

  const tooMany = (left: number) => {
    const retryAfter = Math.max(1, Math.ceil(left / 1000));
    const wait = retryAfter > 90 ? `${Math.ceil(retryAfter / 60)} minutes` : `${retryAfter} seconds`;
    return new ApiError(429, `You've reached Cadence's limit for now. Try again in ${wait}.`, "CADENCE_LIMIT", retryAfter);
  };

  // Several tries, for a window that two requests start together or that ends mid-request.
  for (let attempt = 0; attempt < 6; attempt++) {
    let status: number;
    try {
      const read = await fetch(`${api}/${name}`, options());
      if (!read.ok && read.status !== 404) break;
      const stored = read.ok ? ((await read.json()) as StoredCounter) : null;
      const count = Number(stored?.fields?.count?.integerValue ?? 0);
      const started = Date.parse(stored?.fields?.windowStart?.timestampValue ?? "");
      const left = started + windowSeconds * 1000 - Date.now();
      const running = stored !== null && left > 0;
      if (running && count >= limit) throw tooMany(left);

      const change = running
        ? {
            transform: { document: name, fieldTransforms: [{ fieldPath: "count", increment: { integerValue: "1" } }] },
            currentDocument: { exists: true },
          }
        : {
            update: { name, fields: { count: { integerValue: "1" } } },
            ...(stored ? { updateMask: { fieldPaths: ["count"] } } : {}),
            // A new window starts at Firestore's own time.
            updateTransforms: [{ fieldPath: "windowStart", setToServerValue: "REQUEST_TIME" }],
            currentDocument: stored ? { updateTime: stored.updateTime } : { exists: false },
          };
      const write = await fetch(`${api}/${database}/documents:commit`, {
        ...options(),
        method: "POST",
        body: JSON.stringify({ writes: [change] }),
      });
      if (write.ok) {
        if (!running) return;
        // The new total, so requests that all read the same count can't all get through.
        const result = (await write.json()) as { writeResults?: Array<{ transformResults?: Array<{ integerValue?: string }> }> };
        const total = Number(result.writeResults?.[0]?.transformResults?.[0]?.integerValue);
        if (!Number.isFinite(total)) break;
        if (total > limit) throw tooMany(left);
        return;
      }
      status = write.status;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      break;
    }
    // 400 and 409: someone else wrote first. 403: our clock and Firestore's disagree at a window's edge.
    if (status !== 400 && status !== 409 && status !== 403) break;
    // Uneven waits, so requests that collided don't collide again.
    await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1) + Math.random() * 100));
  }
  // Closed rather than open: without a working counter there is no limit at all.
  console.error("Rate limit check failed. Are the current firestore.rules published?");
  throw unavailable();
}
