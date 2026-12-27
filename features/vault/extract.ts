import { OFFICE_NAME, officePages } from "./officeText";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Slides are often large because of pictures, which are skipped anyway. */
export const MAX_OFFICE_BYTES = 40 * 1024 * 1024;
export const ACCEPT = ".pdf,.pptx,.ppsx,.docx,.txt,.md";
const TIMEOUT_MS = 30_000;

/** Returns one string per page. Throws a readable reason. */
export async function extractPages(file: File, maxBytes = MAX_FILE_BYTES): Promise<string[]> {
  const isOffice = OFFICE_NAME.test(file.name);
  const limit = isOffice ? MAX_OFFICE_BYTES : maxBytes;
  if (file.size > limit) throw new Error(`The file is over ${limit / 1024 / 1024} MB.`);
  const isPdf = file.type === "application/pdf";
  if (!isPdf && !isOffice && !/\.(txt|md)$/i.test(file.name)) {
    throw new Error("Only PDF, PowerPoint (.pptx), Word (.docx), TXT and MD files work.");
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: () => void = () => {};
  const read = async (): Promise<string[]> => {
    if (isOffice) return officePages(await file.arrayBuffer(), file.name);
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
    if (!pages.join("").trim()) throw new Error("No text found. It may be a scan or only pictures.");
    return pages;
  } finally {
    clearTimeout(timer);
    stop();
  }
}
