import { pdfLinesToText } from "./pdf-layout";
import { keepCreditSignal } from "./credit";
import { cleanOcrLines, diagnoseOcr, scoreOcr } from "./ocr-clean";
import { prepareImage } from "./image-prep";
import { columnRows, type OcrWord } from "./ocr-layout";

/** Reading rows (columns kept apart) from the most recent photo or scan, for statement-style bills the line reader cannot use. */
export let lastOcrRows: string[] = [];

export class OcrError extends Error {}

const GOOD_ENOUGH = 60;
/** Longest a whole photo or scan may take before we stop and say so, instead of sitting on a progress bar. */
const OCR_TIMEOUT_MS = 120_000;

/** Reports how far the text reader has got (0 to 1) so the screen can show real progress. */
const report = (fraction: number, stage: string) => {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("overbill:ocr-progress", { detail: { fraction: Math.max(0, Math.min(1, fraction)), stage } }));
};

/**
 * Reads text from a photo or scan with Tesseract, entirely in the browser. The OCR engine and English language data are
 * served from this site (public/ocr), so nothing is downloaded from, or sent to, anyone else.
 *
 * Each page is cleaned up first (orientation, size, contrast, shadows), then read in more than one way. The best-scoring
 * read wins; a sideways or upside-down page is tried in every orientation. Look-alike characters inside amounts
 * (O/0, l/1, S/5, B/8) are repaired. Results are still less reliable than a text PDF, so callers send them to confirmation.
 */
export async function ocrToText(images: Blob[]): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new OcrError("Reading this photo took too long, so we stopped. Try a smaller or sharper image, crop to the bill, or use a PDF with selectable text.")), OCR_TIMEOUT_MS); });
  try { return await Promise.race([ocrCore(images), limit]); } finally { clearTimeout(timer); }
}

async function ocrCore(images: Blob[]): Promise<string> {
  report(0.02, "Starting the text reader");
  const { createWorker, PSM } = await import("tesseract.js");
  const worker = await createWorker(["nld", "eng"], 1, {
    workerPath: "/ocr/worker.min.js",
    corePath: "/ocr/core",
    langPath: "/ocr/lang",
    gzip: true,
    workerBlobURL: false, // a same-origin script, not a blob:, so the security policy can stay strict
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") report(0.15 + m.progress * 0.8, `Reading text (${Math.round(m.progress * 100)}%)`);
      else if (m.status && /loading|initializ/i.test(m.status)) report(0.08, "Loading the text reader");
    },
  }).catch((e: unknown) => { console.error("OCR start failed", e); throw new OcrError("The text reader couldn't start in this browser (it may be low on memory). Close other tabs and try again, or use a PDF with selectable text, a CSV, or paste the text."); });

  let lastWords: OcrWord[] = [];
  const read = async (img: Blob, psm: string) => {
    await worker.setParameters({ tessedit_pageseg_mode: psm as never, preserve_interword_spaces: "1" });
    const { data } = await worker.recognize(img, {}, { blocks: true });
    lastWords = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((w) => ({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, conf: w.confidence })))));
    return data.text;
  };

  report(0.12, "Preparing the image");
  try {
    const pages: string[] = [];
    const pageRows: string[] = [];
    lastOcrRows = [];
    let dims: { width: number; height: number; contrast: number } | undefined;
    for (const original of images) {
      let best = { text: "", score: -1, words: [] as OcrWord[] };
      const consider = (text: string) => { const score = scoreOcr(text); if (score > best.score) best = { text, score, words: lastWords }; };
      let variants = await prepareImage(original, 0).catch(() => null);
      if (!variants) { consider(await read(original, PSM.AUTO)); }
      else {
        dims = { width: variants[0].width, height: variants[0].height, contrast: variants[0].contrast };
        consider(await read(variants[0].blob, PSM.SINGLE_BLOCK));
        if (best.score < GOOD_ENOUGH * 1.5) { const bw = await variants[1](); consider(await read(bw.blob, PSM.SINGLE_BLOCK)); }
        if (best.score < GOOD_ENOUGH * 1.5) consider(await read(variants[0].blob, PSM.SINGLE_COLUMN));
        // Still poor: the page may be sideways or upside down.
        if (best.score < GOOD_ENOUGH) {
          for (const turn of [90, 270, 180] as const) {
            variants = await prepareImage(original, turn).catch(() => null);
            if (!variants) continue;
            consider(await read(variants[0].blob, PSM.SINGLE_BLOCK));
            if (best.score >= GOOD_ENOUGH) break;
          }
        }
      }
      pages.push(best.text);
      pageRows.push(...columnRows(best.words));
    }
    const lines = cleanOcrLines(pages.join("\n").split(/\r?\n/));
    lastOcrRows = pageRows;
    const verdict = diagnoseOcr(lines.join("\n"), dims);
    if (!verdict.ok) throw new OcrError(verdict.message);
    return keepCreditSignal(lines.join("\n"), pdfLinesToText(lines));
  } finally {
    await worker.terminate();
  }
}
