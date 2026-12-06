import { groupIntoLines } from "../extraction/pdf-layout";
import { stripImageMetadata } from "../extraction/strip-exif";
import { SAFE_PDF_OPTIONS } from "../extraction/pdf";
import type { Invoice, SourceBox } from "../types";
import type { Row } from "./xray";
import { cropRect, locateLines } from "./boxes";

/** A document drawn for viewing: page images plus text rows with their positions. Browser only; held in memory. */
export interface Doc { pages: string[]; rows: Row[] }

const cache = new WeakMap<File, Promise<Doc>>();
export function readDoc(file: File): Promise<Doc> {
  let p = cache.get(file);
  if (!p) {
    p = /\.pdf$/i.test(file.name) ? readPdf(file) : readImage(file);
    cache.set(file, p);
    p.catch(() => cache.delete(file));
  }
  return p;
}

async function readPdf(file: File): Promise<Doc> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...SAFE_PDF_OPTIONS });
  const doc = await task.promise;
  const out: Doc = { pages: [], rows: [] };
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 5); p++) {
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: Math.min(1.5, 4096 / Math.max(base.width, base.height)) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
      await page.render({ canvas, viewport: view }).promise;
      out.pages.push(canvas.toDataURL("image/png"));
      const items = (await page.getTextContent()).items.flatMap((i) => {
        if (!("str" in i) || !i.str.trim()) return [];
        // The viewport applies the page origin (CropBox), rotation and user unit, so positions match the rendered image.
        const [x0, y0] = base.convertToViewportPoint(i.transform[4], i.transform[5]), [x1] = base.convertToViewportPoint(i.transform[4] + i.width, i.transform[5] + (i.height || 0)); // the whole text rectangle: on a turned page the width runs along the other axis
        return [{ str: i.str, x: Math.min(x0, x1), y: y0, w: Math.max(Math.abs(x1 - x0), 1) }];
      });
      const bands: (typeof items)[] = [];
      for (const it of items) { const b = bands.find((r) => Math.abs(r[0].y - it.y) < 2.5); if (b) b.push(it); else bands.push([it]); }
      for (const b of bands.sort((a, c) => a[0].y - c[0].y)) { // top of the page first
        const x = Math.min(...b.map((i) => i.x)), end = Math.max(...b.map((i) => i.x + i.w));
        out.rows.push({ text: groupIntoLines(b.map((i) => ({ ...i, y: base.height - i.y }))).join(" "), box: { page: p, x: x / base.width, y: (b[0].y - 11) / base.height, w: (end - x) / base.width, h: 15 / base.height } });
      }
    }
    return out;
  } finally { void task.destroy(); }
}

const dataUrl = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
const loadImage = async (src: string) => { const img = new Image(); img.src = src; await img.decode(); return img; };

async function readImage(file: File): Promise<Doc> {
  const clean = await stripImageMetadata(file); // upright, and the same pixels for display and reading
  const url = await dataUrl(clean);
  const img = await loadImage(url);
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { workerPath: "/ocr/worker.min.js", corePath: "/ocr/core", langPath: "/ocr/lang", gzip: true, workerBlobURL: false });
  try {
    const { data } = await worker.recognize(clean, {}, { blocks: true });
    const rows = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => ({
      text: l.text, box: { page: 1, x: l.bbox.x0 / img.width, y: l.bbox.y0 / img.height, w: (l.bbox.x1 - l.bbox.x0) / img.width, h: (l.bbox.y1 - l.bbox.y0) / img.height },
    }));
    return { pages: [url], rows };
  } finally { await worker.terminate(); }
}

export const locateInFile = async (file: File, inv: Invoice) => locateLines((await readDoc(file)).rows, inv.lineItems);

/** A cut-out of the page around one box, with the line outlined. */
export async function cropSnippet(file: File, box: SourceBox): Promise<string | null> {
  const src = (await readDoc(file)).pages[box.page - 1];
  if (!src) return null;
  const img = await loadImage(src);
  const r = cropRect(box, img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = r.sw; canvas.height = r.sh;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, r.sw, r.sh);
  ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, r.sw, r.sh);
  ctx.strokeStyle = "#b45309"; ctx.lineWidth = 2; ctx.strokeRect(r.mark.x - 2, r.mark.y - 2, r.mark.w + 4, r.mark.h + 4);
  return canvas.toDataURL("image/png");
}
