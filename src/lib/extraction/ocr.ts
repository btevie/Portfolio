import { pdfLinesToText } from "./pdf-layout";
import { stripImageMetadata } from "./strip-exif";
import { keepCreditSignal } from "./credit";
import { cleanOcrLines, diagnoseOcr, scoreOcr } from "./ocr-clean";
import { VisionRejected } from "./vision-preprocess";
import { preprocessOffThread } from "./vision-offthread";
import { firstReadIsSufficient, fuseHypotheses, type Hypothesis } from "./ocr-ensemble";
import { bindColumns, boundLinesToText, type Binding, scaleAnchors } from "./column-bind";
import { stitchPages } from "./stitch-pages";
import { columnRows, type OcrWord } from "./ocr-layout";
import { figuresOutOfStep, OUT_OF_STEP_MESSAGE } from "./two-pass";

/** Text plus reading rows (columns kept apart), for statement-style bills the line reader cannot use. */
export interface OcrResult { /** Rows two reads of the image gave different amounts for. */ disputed?: string[]; /** Mean word confidence, 0-100. */ confidence?: number;  text: string; rows: string[]; /** Item lines bound to their column headings by position, when the page has a heading row. */ bound?: string[]; /** Why decimal points or minus signs may be wrong on these photos. */ warnings?: string[] }

export class OcrError extends Error {}

const GOOD_ENOUGH = 60;
/** Longest a whole photo or scan may take before we stop and say so, instead of sitting on a progress bar. */
const OCR_TIMEOUT_MS = 180_000;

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
/** Every image is re-encoded through a canvas before it is read or previewed, so EXIF GPS and camera details never go further. */
const stripAll = (images: Blob[]) => Promise.all(images.map(stripImageMetadata));

export async function ocrToText(images: Blob[]): Promise<string> { return (await ocrRead(images)).text; }

export async function ocrRead(images: Blob[]): Promise<OcrResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => { stopWorker(); reject(new OcrError("Reading this photo took too long, so we stopped. Try a smaller or sharper image, crop to the bill, or use a PDF with selectable text.")); }, OCR_TIMEOUT_MS); });
  try { return await Promise.race([stripAll(images).then(ocrCore), limit]); } finally { clearTimeout(timer); }
}


/**
 * One Tesseract worker is created lazily and reused across reads (creating one loads the engine and language data every time),
 * and terminated after a quiet period so it does not hold memory. Reads are serialised: a worker runs one job at a time.
 */
type Worker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;
const IDLE_MS = 60_000;
let workerPromise: Promise<Worker> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let active = 0;

async function getWorker(): Promise<Worker> {
  clearTimeout(idleTimer);
  active++;
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      return createWorker(["nld", "eng"], 1, {
        workerPath: "/ocr/worker.min.js",
        corePath: "/ocr/core",
        langPath: "/ocr/lang",
        gzip: true,
        workerBlobURL: false, // a same-origin script, not a blob:, so the security policy can stay strict
        logger: (m: { status?: string; progress?: number }) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") report(0.15 + m.progress * 0.8, `Reading text (${Math.round(m.progress * 100)}%)`);
          else if (m.status && /loading|initializ/i.test(m.status)) report(0.08, "Loading the text reader");
        },
      });
    })().catch((e: unknown) => { workerPromise = null; active--; console.error("OCR start failed", e instanceof Error ? e.name : "error" /* never log what the reader saw */); throw new OcrError("The text reader couldn't start in this browser (it may be low on memory). Close other tabs and try again, or use a PDF with selectable text, a CSV, or paste the text."); });
  }
  return workerPromise;
}

/** Ends the reader and whatever it is still working on, so a retry starts on a fresh one. */
function stopWorker() {
  const p = workerPromise; workerPromise = null;
  void p?.then((w) => w.terminate()).catch(() => {});
}

function scheduleIdleTerminate() {
  active = Math.max(0, active - 1);
  if (active > 0) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(stopWorker, IDLE_MS);
}

async function ocrCore(images: Blob[]): Promise<OcrResult> {
  report(0.02, "Starting the text reader");
  const { PSM } = await import("tesseract.js");
  const worker = await getWorker();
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
    const pageRows: string[] = [], pageBound: string[] = [], disputed: string[] = [], confidences: number[] = [], warnings = new Set<string>();
    let anchors: Binding["anchors"] | undefined, anchorWidth = 0;
    let dims: { width: number; height: number; contrast: number } | undefined;
    for (const original of images) {
      const hyps: Hypothesis[] = [];
      const run = async (rotate: 0 | 90 | 180 | 270, onlyFirst: boolean) => {
        const pre = await preprocessOffThread(original, rotate);
        dims = { width: pre.width, height: pre.height, contrast: pre.triage.contrast };
        for (const w of pre.warnings) warnings.add(w);
        for (const p of onlyFirst ? pre.passes.slice(0, 1) : pre.passes) {
          const text = await read(p.blob, PSM.SINGLE_BLOCK);
          const h = { label: rotate ? `${p.label}@${rotate}` : p.label, text, words: lastWords };
          hyps.push(h);
          // Fast path: a first read that already reconciles exactly needs no further passes (the common clean-scan case).
          if (!onlyFirst && hyps.length === 1 && firstReadIsSufficient(h, GOOD_ENOUGH)) break;
        }
      };
      try { await run(0, false); }
      catch (e) {
        // A picture too blurry or too dark to read numbers from is refused with advice; anything else (undecodable image) falls back to a plain read.
        if (e instanceof VisionRejected) throw new OcrError(e.message);
        hyps.push({ label: "raw", text: await read(original, PSM.AUTO), words: lastWords });
      }
      let fused = fuseHypotheses(hyps);
      // Still poor: the page may be sideways or upside down.
      if (scoreOcr(fused.text) < GOOD_ENOUGH) {
        for (const turn of [90, 270, 180] as const) {
          try { await run(turn, true); } catch { continue; }
          fused = fuseHypotheses(hyps);
          if (scoreOcr(fused.text) >= GOOD_ENOUGH) break;
        }
      }
      pages.push(fused.text);
      disputed.push(...fused.disputed);
      confidences.push(...fused.words.flatMap((w) => (typeof w.conf === "number" && Number.isFinite(w.conf) ? [w.conf] : [])));
      pageRows.push(...columnRows(fused.words));
      const width = dims?.width ?? 0;
      const b = bindColumns(fused.words, "EUR", anchors && anchorWidth && width && Math.abs(width / anchorWidth - 1) > 0.2 ? scaleAnchors(anchors, width / anchorWidth) : anchors);
      if (b) { anchors = b.anchors; anchorWidth = width; pageBound.push(...boundLinesToText(b)); }
    }
    const lines = cleanOcrLines(stitchPages(pages.map((p) => p.split(/\r?\n/))).lines);
    const verdict = diagnoseOcr(lines.join("\n"), dims);
    if (!verdict.ok) throw new OcrError(verdict.message);
    // Checked on the lines as read, before they are reshaped: names and figures out of step can still add up.
    if (figuresOutOfStep(lines.join("\n"))) throw new OcrError(OUT_OF_STEP_MESSAGE);
    return { text: keepCreditSignal(lines.join("\n"), pdfLinesToText(lines)), rows: pageRows, ...(disputed.length ? { disputed } : {}), ...(confidences.length ? { confidence: Math.round(confidences.reduce((a, c) => a + c, 0) / confidences.length) } : {}), ...(pageBound.length ? { bound: pageBound } : {}), ...(warnings.size ? { warnings: [...warnings] } : {}) };
  } finally {
    scheduleIdleTerminate();
  }
}
