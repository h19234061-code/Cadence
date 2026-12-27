import type { GenerateContentStreamResult, SingleRequestOptions } from "@google/generative-ai";

export interface OpenStream {
  first: string;
  rest: AsyncIterator<{ text(): string }>;
  stop: () => void;
}

/**
 * Starts a reply and waits for its first words. A silent model is given up on after
 * `firstWordsMs`; a reply that has started may run until `endBy`.
 */
export async function openStream(
  start: (options: SingleRequestOptions) => Promise<GenerateContentStreamResult>,
  firstWordsMs: number,
  endBy: number
): Promise<OpenStream> {
  const control = new AbortController();
  let timer = setTimeout(() => control.abort(), firstWordsMs);
  try {
    const result = await start({ signal: control.signal });
    // The combined reply fails along with the stream; the stream's error is the one handled.
    result.response.catch(() => {});
    const rest = result.stream[Symbol.asyncIterator]();
    const first = await rest.next();
    clearTimeout(timer);
    timer = setTimeout(() => control.abort(), Math.max(0, endBy - Date.now()));
    return { first: first.done ? "" : first.value.text(), rest, stop: () => clearTimeout(timer) };
  } catch (err) {
    clearTimeout(timer);
    // Reading an aborted stream can report a parse failure, so say what really happened.
    if (control.signal.aborted) throw new DOMException("The request was aborted.", "AbortError");
    throw err;
  }
}
