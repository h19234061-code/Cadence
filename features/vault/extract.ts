export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const ACCEPT = ".pdf,.txt,.md";
const TIMEOUT_MS = 30_000;

/** Returns one string per page. Throws a readable reason. */
export async function extractPages(file: File): Promise<string[]> {
  if (file.size > MAX_FILE_BYTES) throw new Error("The file is over 10 MB.");
  const isPdf = file.type === "application/pdf";
  if (!isPdf && !/\.(txt|md)$/i.test(file.name)) throw new Error("Only PDF, TXT and MD files work.");

  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: () => void = () => {};
  const read = async (): Promise<string[]> => {
    if (!isPdf) return [await file.text()];
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
    stop = () => void task.destroy();
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      pages.push(content.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : " ") : "")).join(""));
    }
    return pages;
  };
  try {
    const pages = await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Reading the file timed out.")), TIMEOUT_MS);
      }),
    ]);
    if (!pages.join("").trim()) throw new Error("No text found. It may be a scanned PDF.");
    return pages;
  } finally {
    clearTimeout(timer);
    stop();
  }
}
