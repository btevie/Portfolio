/**
 * Time and size limits for reading a document. A slow or oversized file ends with a plain message instead of a spinner that never
 * finishes. Honest limit: this stops WAITING. It cannot interrupt work that is already running on the page's thread (a tight loop
 * would still block the tab), so heavy readers should run in a worker or take the AbortController passed to `withDeadline`.
 */
export const READ_TIMEOUT_MS = 15_000;
/** Hard ceiling on one file, whatever else is configured. */
export const HARD_MAX_FILE_BYTES = 25 * 1024 * 1024;
/** Hard ceiling on PDF pages, whatever else is configured. */
export const HARD_MAX_PDF_PAGES = 100;

export class ReadTimeout extends Error {
  constructor(what: string) { super(`Reading this ${what} took too long, so it was stopped. Try a smaller or simpler file, or paste the text.`); this.name = "ReadTimeout"; }
}

/** Rejects with ReadTimeout if `work` has not finished in time. The optional AbortController is aborted so cooperative work can stop; work that ignores it keeps running in the background and its result is discarded. */
export async function withDeadline<T>(work: Promise<T>, what: string, ms = READ_TIMEOUT_MS, ac?: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => { ac?.abort(); reject(new ReadTimeout(what)); }, ms); });
  try { return await Promise.race([work, limit]); } finally { clearTimeout(timer); work.catch(() => undefined); }
}

export function assertFileSize(bytes: number): void {
  if (bytes > HARD_MAX_FILE_BYTES) throw new Error(`This file is larger than ${HARD_MAX_FILE_BYTES / 1024 / 1024} MB, so it was not opened.`);
}
