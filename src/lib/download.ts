export const withBom = (csv: string) => (csv.startsWith("\uFEFF") ? csv : `\uFEFF${csv}`);

/**
 * Every object URL goes through here so it is always revoked: a leaked blob URL keeps the whole file (an invoice, a backup) alive in
 * memory for the life of the tab, and stays readable by any script that learns the address.
 */
const downloadListeners = new Set<(filename: string) => void>();
/** Tells the listener the name (never the content) of every file saved through `downloadBlob`. Used for the audit workpaper. */
export function onDownload(cb: (filename: string) => void): () => void { downloadListeners.add(cb); return () => { downloadListeners.delete(cb); }; }

export function downloadBlob(data: Blob | string, filename: string, type = "application/octet-stream"): void {
  // Excel reads a CSV without a byte-order mark in the local code page, which garbles "Röntgenfoto" and "€".
  const blob = typeof data === "string" ? new Blob([filename.endsWith(".csv") ? withBom(data) : data], { type: filename.endsWith(".csv") ? "text/csv;charset=utf-8" : type }) : data;
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.append(a);
    try { a.click(); } finally { a.remove(); }
  } finally {
    URL.revokeObjectURL(url); // the browser has already started the save; the address is not needed any more
  }
  for (const cb of downloadListeners) { try { cb(filename); } catch { /* a logging failure must never block a save */ } }
}

/** Opens a generated page in a new tab. The tab needs the address to load, so it is revoked once it has (or after a short cap, or at once on failure). */
export function openBlobInTab(html: string, type = "text/html"): void {
  const url = URL.createObjectURL(new Blob([html], { type }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    window.open(url, "_blank", "noopener,noreferrer");
    timer = setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } catch (e) {
    URL.revokeObjectURL(url);
    if (timer) clearTimeout(timer);
    throw e;
  }
}

/** Opens a file the person added (a PDF, say) in a new tab. Same short-lived address as above. */
export function openFileInTab(file: Blob): void {
  const url = URL.createObjectURL(file);
  const timer = setTimeout(() => URL.revokeObjectURL(url), 30_000);
  try { window.open(url, "_blank", "noopener,noreferrer"); } catch (e) { clearTimeout(timer); URL.revokeObjectURL(url); throw e; }
}
