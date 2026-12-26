/** Firestore rejects documents over 1 MiB, so history is kept well below that. */
const MAX_HISTORY_BYTES = 600_000;
const MAX_MESSAGES = 150;

/** The newest messages that still fit in one saved session. */
export function trimHistory<T>(messages: T[], maxBytes = MAX_HISTORY_BYTES): T[] {
  const encoder = new TextEncoder();
  let size = 0;
  let start = messages.length;
  while (start > 0 && messages.length - start < MAX_MESSAGES) {
    size += encoder.encode(JSON.stringify(messages[start - 1])).length;
    if (size > maxBytes) break;
    start -= 1;
  }
  return messages.slice(start);
}

/**
 * True when the saved session changed after the last message on this screen, for example
 * on another device. A screen whose own save failed is newer, so it is kept.
 */
export function savedIsNewer(screen: Array<{ created_at: string }>, savedUpdatedAt: string): boolean {
  const last = screen.at(-1)?.created_at;
  return !last || savedUpdatedAt > last;
}

/** Gives up on a slow read, so bad Wi-Fi can't hold up a message. */
export function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      }
    );
  });
}
