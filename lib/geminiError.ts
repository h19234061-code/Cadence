/** The HTTP status Google answered with. The SDK only reports it inside the message. */
function googleStatus(err: unknown): number | null {
  const found = err instanceof Error ? /\[(\d{3})\b/.exec(err.message) : null;
  return found ? Number(found[1]) : null;
}

/** A failure that another model may not have. Each model has its own usage limit. */
export function isOverloaded(err: unknown): boolean {
  const status = googleStatus(err);
  return status === 429 || status === 500 || status === 503;
}

/** The SDK gave up waiting because our time limit passed. */
export function isTimeout(err: unknown): boolean {
  return err instanceof Error && /abort/i.test(`${err.name} ${err.message}`);
}

/** A message for the student. Raw provider errors are never passed on. */
export function describeGeminiError(err: unknown): { status: number; error: string; code: string } {
  const message = err instanceof Error ? err.message.toLowerCase() : "";
  const google = googleStatus(err);

  if (
    message.includes("api key not valid") ||
    message.includes("api_key_invalid") ||
    message.includes("api key expired") ||
    google === 403 ||
    message.includes("permission_denied")
  ) {
    return {
      status: 401,
      code: "INVALID_KEY",
      error: "Google rejected that Gemini key. Check that you copied the whole key, then paste it again.",
    };
  }
  if (google === 429 || message.includes("quota") || message.includes("resource_exhausted")) {
    return {
      status: 429,
      code: "RATE_LIMITED",
      error: "You've hit your Gemini limit for now. Wait a minute and try again. Free keys have daily limits.",
    };
  }
  const reason = isTimeout(err)
    ? "Google's AI took too long to answer. Try again in a few minutes."
    : isOverloaded(err)
    ? "Google's AI is overloaded right now. Try again in a few minutes."
    : google === 404
      ? "Your Gemini key can't use the tutor's model."
      : google === 400
        ? "Google couldn't accept that request. Try without attached files."
        : "The tutor couldn't answer just now. Please try again.";
  return {
    status: 502,
    code: "UPSTREAM_ERROR",
    error: google ? `${reason} (Google error ${google})` : reason,
  };
}
