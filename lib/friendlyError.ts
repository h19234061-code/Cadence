/**
 * Turns raw Firebase / network errors into short messages a student can act on.
 * The original error is still logged to the console for debugging.
 */
export function friendlyError(
  err: unknown,
  fallback = "Something went wrong. Please try again."
): string {
  console.error(err);

  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code).toLowerCase()
      : "";
  const message = err instanceof Error ? err.message.toLowerCase() : "";

  if (
    code.includes("permission-denied") ||
    message.includes("missing or insufficient permissions")
  ) {
    return "You don't have access to that data. Try signing out and back in.";
  }
  if (code.includes("not-found") || message.includes("no document to update")) {
    return "That item was rebuilt or removed, probably by a sync. Go back to Today to find the current version.";
  }
  if (code.includes("unauthenticated")) {
    return "Your session expired. Please sign in again.";
  }
  if (
    code.includes("unavailable") ||
    code.includes("network") ||
    message.includes("network") ||
    message.includes("offline") ||
    message.includes("failed to fetch")
  ) {
    return "Can't reach the server. Check your connection and try again.";
  }
  if (code.includes("resource-exhausted") || code.includes("quota")) {
    return "Too many requests right now. Wait a minute and try again.";
  }
  return fallback;
}
