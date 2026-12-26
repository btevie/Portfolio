import { groupIntoLines, pdfLinesToText } from "./pdf-layout";
import { stitchPages } from "./stitch-pages";
import { MAX_RISKS, scanOperators, scanTextLayer, type LayerItem, type LayerRisk } from "./text-layer-guard";

/** Same event the OCR reader uses, so the upload dialog shows "Reading page 2 of 8" for text PDFs too. */
const report = (fraction: number, stage: string) => {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("overbill:ocr-progress", { detail: { fraction: Math.max(0, Math.min(1, fraction)), stage } }));
};

export class NoTextLayerError extends Error {}
export class PdfPageLimitError extends Error {}
export const MAX_PDF_PAGES = 5; // hard ceiling is 100; bills longer than 5 pages are refused so no line item is silently skipped

import { scanDpi } from "./capture-quality";
import type { PdfMeta } from "./reissue-signals";

/** pdf.js settings that switch off everything a hostile PDF could use: scripts, eval-compiled fonts, XFA forms, link and action handling, remote fetching. */
const SAFE_PDF_OPTIONS = { isEvalSupported: false, enableXfa: false, enableScripting: false, disableAutoFetch: true, disableStream: true, stopAtErrors: false, useWorkerFetch: false, maxImageSize: 16_000_000, useSystemFonts: false } as const;

export interface PdfAttachment { name: string; data: Uint8Array }
/** `pages` is the raw text of each page (for finding invoice numbers and page markers); `pageLines` are the same lines, ready for `pdfLinesToText`. */
export interface PdfRead { pages: string[]; pageLines: string[][]; attachments: PdfAttachment[]; numPages: number; /** Ways the text layer can differ from the printed page (overlaid, tiny or off-page figures, hidden characters). */ risks: LayerRisk[]; meta?: PdfMeta; /** For pages with no text: the lowest real resolution of the scans on them. */ scanDpi?: number }

/**
 * Opens a PDF entirely in the browser (pdf.js, same-origin worker) and returns the text of each page and any files embedded in it
 * (a Factur-X / ZUGFeRD invoice carries its XML this way). Nothing is uploaded. Reads at most `maxPages`; a longer PDF throws PdfPageLimitError.
 */
export async function readPdf(data: ArrayBuffer, maxPages = MAX_PDF_PAGES): Promise<PdfRead> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  // pdf.js hands the bytes to its worker, which takes ownership. Give it a copy so the caller's buffer survives for scan recovery.
  const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), ...SAFE_PDF_OPTIONS });
  const doc = await task.promise;
  try {
    if (doc.numPages > maxPages) throw new PdfPageLimitError(`This PDF has more than ${maxPages} pages. Export it as a CSV or paste the invoice text so no line items are missed.`);
    const pageLines: string[][] = [], layer: LayerItem[] = [], inked: LayerRisk[] = [], dpis: number[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      report((p - 1) / doc.numPages, `Reading page ${p} of ${doc.numPages}`);
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      // A page stored turned (/Rotate) has its rows running along x. Group in the coordinates the page is shown in.
      const shown = page.rotate % 360 ? page.getViewport({ scale: 1 }) : null;
      const at = (x: number, y: number) => { if (!shown) return { x, y }; const [vx, vy] = shown.convertToViewportPoint(x, y); return { x: vx, y: -vy }; };
      const items = content.items.flatMap((i) => ("str" in i ? [{ str: i.str, ...at(i.transform[4], i.transform[5]), w: i.width }] : []));
      const view = page.view, pageW = view[2] - view[0], pageH = view[3] - view[1];
      for (const i of content.items) if ("str" in i) layer.push({ str: i.str, x: i.transform[4] - view[0], y: i.transform[5] - view[1], w: i.width, h: Math.abs(i.transform[3]) || i.height, page: p, pageW, pageH });
      try {
        const o = await page.getOperatorList(), { OPS } = pdfjs;
        if (!items.some((i) => i.str.trim())) {
          const images = o.fnArray.flatMap((fn, n) => (fn === OPS.paintImageXObject ? [{ w: Number(o.argsArray[n][1]), h: Number(o.argsArray[n][2]) }] : []));
          const dpi = scanDpi(images, pageW, pageH);
          if (dpi !== undefined) dpis.push(dpi);
        }
        inked.push(...scanOperators(p, o.fnArray, o.argsArray, { save: OPS.save, restore: OPS.restore, setFillRGBColor: OPS.setFillRGBColor, setTextRenderingMode: OPS.setTextRenderingMode, showText: OPS.showText, showSpacedText: OPS.showSpacedText, nextLineShowText: OPS.nextLineShowText, nextLineSetSpacingShowText: OPS.nextLineSetSpacingShowText }));
      } catch { /* a page whose drawing operators cannot be read is judged on its text items alone */ }
      pageLines.push(groupIntoLines(items));
    }
    const attachments: PdfAttachment[] = [];
    try {
      const files = (await doc.getAttachments()) as Record<string, { filename?: string; content?: Uint8Array }> | null;
      for (const f of Object.values(files ?? {}).slice(0, 10)) if (f?.content && f.content.byteLength <= MAX_ATTACHMENT_BYTES) attachments.push({ name: String(f.filename ?? "").slice(0, 120), data: new Uint8Array(f.content) });
    } catch { /* a PDF whose attachment table cannot be read is read as an ordinary PDF */ }
    let meta: PdfMeta | undefined;
    try {
      const info = (await doc.getMetadata()).info as { CreationDate?: string; ModDate?: string; Producer?: string };
      meta = { created: info.CreationDate, modified: info.ModDate, producer: info.Producer?.slice(0, 120) };
    } catch { /* metadata is advisory: a PDF without it is read all the same */ }
    return { meta, ...(dpis.length ? { scanDpi: Math.min(...dpis) } : {}), pages: pageLines.map((l) => l.join("\n")), pageLines, attachments, numPages: doc.numPages, risks: [...inked, ...scanTextLayer(layer)].slice(0, MAX_RISKS) };
  } finally {
    void task.destroy();
  }
}
const MAX_ATTACHMENT_BYTES = 2_000_000;

/** True when a page list carries so little text that the PDF is a scan. */
export const hasTextLayer = (pages: readonly string[]) => pages.join("").replace(/\s/g, "").length >= 20;

/**
 * Reads the text layer of a PDF entirely in the browser. Returns text in the form `parseText` understands.
 * Scanned PDFs have no text layer and throw NoTextLayerError.
 */
export async function pdfToText(data: ArrayBuffer): Promise<string> {
  const { pages, pageLines } = await readPdf(data);
  if (!hasTextLayer(pages)) throw new NoTextLayerError("This PDF has no selectable text (it looks like a scan).");
  return pdfLinesToText(stitchPages(pageLines).lines);
}

/** Largest canvas drawn for OCR: enough detail to read a page, small enough that no page can exhaust browser memory. */
const MAX_CANVAS_SIDE = 4096;
const MAX_CANVAS_PIXELS = 16_000_000;

/** Draws the pages of a PDF to images so a scan can be read by OCR. Every permitted page is drawn, so a total on a later page is not missed. */
export async function pdfToImages(data: ArrayBuffer, maxPages = MAX_PDF_PAGES): Promise<Blob[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), ...SAFE_PDF_OPTIONS });
  const doc = await task.promise;
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new PdfPageLimitError(`This PDF has more than ${MAX_PDF_PAGES} pages. Export it as a CSV or paste the invoice text so no line items are missed.`);
    const out: Blob[] = [];
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2, MAX_CANVAS_SIDE / Math.max(base.width, base.height), Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      out.push(await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't render the page."))), "image/png")));
    }
    return out;
  } finally {
    void task.destroy();
  }
}
