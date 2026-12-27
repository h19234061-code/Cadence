/** Asks Gemini which topic each unsorted file belongs to, 8 files to a request. */
const BATCH = 8;

export const sortRequests = (files: number) => Math.ceil(files / BATCH);

export async function sortWithAi(
  key: string,
  topics: Array<{ id: string; name: string }>,
  files: Array<{ id: string; title: string; text: string }>
): Promise<Record<string, string>> {
  const placed: Record<string, string> = {};
  for (let start = 0; start < files.length; start += BATCH) {
    const res = await fetch("/api/study-guide", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-gemini-key": key },
      body: JSON.stringify({
        topics: topics.map((t) => t.name),
        items: files.slice(start, start + BATCH).map((f) => ({ id: f.id, title: f.title, excerpt: f.text.slice(0, 2600) })),
      }),
      signal: AbortSignal.timeout(65_000),
    });
    const data = (await res.json().catch(() => ({}))) as { matches?: Array<{ id?: unknown; topics?: unknown }>; error?: string };
    if (!res.ok) throw new Error(data.error ?? "The AI didn't answer.");
    for (const match of data.matches ?? []) {
      const index: unknown = Array.isArray(match?.topics) ? match.topics[0] : undefined;
      const topic = typeof index === "number" ? topics[index] : undefined;
      if (topic && files.some((f) => f.id === match.id)) placed[String(match.id)] = topic.id;
    }
  }
  return placed;
}
