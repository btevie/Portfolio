/**
 * Computer-vision preparation for OCR. Everything up to `preprocessForOcr` is pure typed-array maths (no DOM), so it is
 * unit-tested; only the last function touches a canvas. Order: triage (blur/contrast) -> crop UI bars -> deskew -> upscale
 * -> three complementary reads (adaptive threshold, CLAHE + unsharp, and the inverse for dark-mode screenshots).
 */
import { assessCapture, retakeMessage } from "./capture-quality";

export interface Gray { data: Uint8ClampedArray; w: number; h: number }

export const makeGray = (w: number, h: number, fill = 255): Gray => ({ data: new Uint8ClampedArray(w * h).fill(fill), w, h });

export function meanLuminance(g: Gray): number {
  let s = 0;
  for (let i = 0; i < g.data.length; i++) s += g.data[i];
  return s / Math.max(1, g.data.length);
}

/** Spread between the 2nd and 98th percentile of brightness (0-255). */
export function contrastScore(g: Gray): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.data.length; i++) hist[g.data[i]]++;
  const at = (p: number) => { let n = 0; const goal = g.data.length * p; for (let v = 0; v < 256; v++) { n += hist[v]; if (n >= goal) return v; } return 255; };
  return at(0.98) - at(0.02);
}

/** Box-average downscale so sharpness is measured at a comparable size whatever the photo's resolution. */
export function downscale(g: Gray, maxSide: number): Gray {
  const f = Math.max(g.w, g.h) / maxSide;
  if (f <= 1) return g;
  const w = Math.max(1, Math.floor(g.w / f)), h = Math.max(1, Math.floor(g.h / f));
  const out = makeGray(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor(x * f), x1 = Math.max(x0 + 1, Math.floor((x + 1) * f)), y0 = Math.floor(y * f), y1 = Math.max(y0 + 1, Math.floor((y + 1) * f));
    let s = 0, n = 0;
    for (let yy = y0; yy < y1 && yy < g.h; yy++) for (let xx = x0; xx < x1 && xx < g.w; xx++) { s += g.data[yy * g.w + xx]; n++; }
    out.data[y * w + x] = n ? s / n : 255;
  }
  return out;
}

/** Variance of the Laplacian: the standard fast sharpness score. Low = blurry. */
export function laplacianVariance(g: Gray): number {
  const { data, w, h } = g;
  if (w < 3 || h < 3) return 0;
  let sum = 0, sumSq = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const v = data[i - 1] + data[i + 1] + data[i - w] + data[i + w] - 4 * data[i];
    sum += v; sumSq += v * v; n++;
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

export interface Triage { sharpness: number; contrast: number; mean: number; dark: boolean; verdict: "ok" | "soft" | "unreadable"; message?: string }

export const BLUR_MESSAGE = "Image is too blurry to read numbers reliably. Try zooming in on the itemized section, or take a closer photo in brighter light.";
export const LOW_CONTRAST_MESSAGE = "This image is too dark or washed out to read numbers reliably. Retake it in brighter light with the page flat, or zoom in on the itemized section.";

export const RETAKE_ADVICE = "Retake it closer and flat, or crop to the charges, and check every amount and sign against the paper.";

/**
 * Readable enough to try, but not to trust a decimal point or a minus sign: they are a few pixels each, and blur, faint print, a tilted
 * page or a small photo loses them first. `longSide` is the photo's own size before any upscaling.
 */
export function qualityWarnings(t: Pick<Triage, "sharpness" | "contrast">, skew: number, longSide: number): string[] {
  const why = assessCapture({ ...t, skew, longSide }).filter((r) => r.decision === "hold").map((r) => r.why);
  return why.length ? [`Held for review. Decimal points and minus signs may be unreliable on this photo: ${why.join(", ")}. ${RETAKE_ADVICE}`] : [];
}

/** Fails closed: an image whose digits cannot be told apart is refused rather than guessed. Thresholds are for an 800 px measurement. */
export function triage(g: Gray): Triage {
  const small = downscale(g, 800);
  const sharpness = laplacianVariance(small), contrast = contrastScore(small), mean = meanLuminance(small);
  const base = { sharpness, contrast, mean, dark: mean < 85 };
  if (contrast < 30) return { ...base, verdict: "unreadable", message: LOW_CONTRAST_MESSAGE };
  if (sharpness < 12) return { ...base, verdict: "unreadable", message: BLUR_MESSAGE };
  return { ...base, verdict: sharpness < 60 ? "soft" : "ok" };
}

export const invert = (g: Gray): Gray => ({ ...g, data: g.data.map((v) => 255 - v) as unknown as Uint8ClampedArray });

function integrals(g: Gray) {
  const { data, w, h } = g, W = w + 1;
  const s = new Float64Array(W * (h + 1)), s2 = new Float64Array(W * (h + 1));
  for (let y = 1; y <= h; y++) {
    let r = 0, r2 = 0;
    for (let x = 1; x <= w; x++) { const v = data[(y - 1) * w + (x - 1)]; r += v; r2 += v * v; s[y * W + x] = s[(y - 1) * W + x] + r; s2[y * W + x] = s2[(y - 1) * W + x] + r2; }
  }
  return { s, s2, W };
}

/** Sauvola local threshold: T = m * (1 + k * (sd / R - 1)). Survives shadows, glare and low-contrast phone photos. */
export function sauvola(g: Gray, window = 0, k = 0.3, R = 128): Gray {
  const { w, h, data } = g;
  const r = window || Math.max(8, Math.round(Math.min(w, h) / 24));
  const { s, s2, W } = integrals(g);
  const out = makeGray(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r), y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
    const n = (x1 - x0 + 1) * (y1 - y0 + 1);
    const a = (y1 + 1) * W + x1 + 1, b = y0 * W + x1 + 1, c = (y1 + 1) * W + x0, d = y0 * W + x0;
    const m = (s[a] - s[b] - s[c] + s[d]) / n;
    const sd = Math.sqrt(Math.max(0, (s2[a] - s2[b] - s2[c] + s2[d]) / n - m * m));
    out.data[y * w + x] = data[y * w + x] <= m * (1 + k * (sd / R - 1)) ? 0 : 255;
  }
  return out;
}

/** Unsharp mask with a box blur: sharpens small, soft digits. */
export function unsharp(g: Gray, amount = 1.2, radius = 1): Gray {
  const { w, h, data } = g;
  const { s, W } = integrals(g);
  const out = makeGray(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - radius), x1 = Math.min(w - 1, x + radius), y0 = Math.max(0, y - radius), y1 = Math.min(h - 1, y + radius);
    const n = (x1 - x0 + 1) * (y1 - y0 + 1);
    const blur = (s[(y1 + 1) * W + x1 + 1] - s[y0 * W + x1 + 1] - s[(y1 + 1) * W + x0] + s[y0 * W + x0]) / n;
    out.data[y * w + x] = data[y * w + x] + amount * (data[y * w + x] - blur);
  }
  return out;
}

/** Contrast-limited adaptive histogram equalisation on tiles, with bilinear blending between tile mappings. */
export function clahe(g: Gray, tiles = 8, clip = 3): Gray {
  const { w, h, data } = g;
  const tw = Math.max(1, Math.ceil(w / tiles)), th = Math.max(1, Math.ceil(h / tiles));
  const maps: Uint8Array[] = [];
  for (let ty = 0; ty < tiles; ty++) for (let tx = 0; tx < tiles; tx++) {
    const hist = new Float64Array(256);
    let n = 0;
    for (let y = ty * th; y < Math.min(h, (ty + 1) * th); y++) for (let x = tx * tw; x < Math.min(w, (tx + 1) * tw); x++) { hist[data[y * w + x]]++; n++; }
    const map = new Uint8Array(256);
    if (n) {
      const limit = Math.max(1, (clip * n) / 256);
      let excess = 0;
      for (let i = 0; i < 256; i++) if (hist[i] > limit) { excess += hist[i] - limit; hist[i] = limit; }
      const add = excess / 256;
      let cdf = 0;
      for (let i = 0; i < 256; i++) { cdf += hist[i] + add; map[i] = Math.min(255, Math.round((cdf / n) * 255)); }
    } else for (let i = 0; i < 256; i++) map[i] = i;
    maps.push(map);
  }
  const out = makeGray(w, h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(tiles - 1, Math.max(0, y / th - 0.5)), ty0 = Math.floor(fy), ty1 = Math.min(tiles - 1, ty0 + 1), wy = fy - ty0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(tiles - 1, Math.max(0, x / tw - 0.5)), tx0 = Math.floor(fx), tx1 = Math.min(tiles - 1, tx0 + 1), wx = fx - tx0;
      const v = data[y * w + x];
      const top = maps[ty0 * tiles + tx0][v] * (1 - wx) + maps[ty0 * tiles + tx1][v] * wx;
      const bot = maps[ty1 * tiles + tx0][v] * (1 - wx) + maps[ty1 * tiles + tx1][v] * wx;
      out.data[y * w + x] = top * (1 - wy) + bot * wy;
    }
  }
  return out;
}

/**
 * Correction angle in degrees (-15..15) to pass to `rotateGray`: the rotation that makes the horizontal ink projection most "peaky"
 * (text rows alternate dense/empty when level). Returns 0 when there is too little ink to decide.
 */
export function estimateSkew(g: Gray): number {
  const small = downscale(g, 600);
  const bin = sauvola(small);
  const pts: [number, number][] = [];
  for (let y = 0; y < bin.h; y++) for (let x = 0; x < bin.w; x++) if (bin.data[y * bin.w + x] === 0) pts.push([x, y]);
  if (pts.length < 200 || pts.length > bin.w * bin.h * 0.6) return 0;
  const cx = bin.w / 2, cy = bin.h / 2;
  const score = (deg: number) => {
    const t = (deg * Math.PI) / 180, sin = Math.sin(t), cos = Math.cos(t);
    const rows = new Float64Array(bin.h * 2 + 4);
    for (const [x, y] of pts) { const yy = Math.round((y - cy) * cos - (x - cx) * sin + bin.h); if (yy >= 0 && yy < rows.length) rows[yy]++; }
    let mean = 0; for (const v of rows) mean += v; mean /= rows.length;
    let varr = 0; for (const v of rows) varr += (v - mean) ** 2;
    return varr;
  };
  let best = 0, bestS = -1;
  for (let a = -15; a <= 15; a += 1) { const s = score(a); if (s > bestS) { bestS = s; best = a; } }
  for (let a = best - 1; a <= best + 1; a += 0.25) { const s = score(a); if (s > bestS) { bestS = s; best = a; } }
  // A level page scores about the same at 0 as at a tiny angle; only rotate when the gain is real.
  return Math.abs(best) < 0.5 || score(best) < score(0) * 1.03 ? 0 : -best;
}

/** Rotates by `deg` (positive = clockwise) about the centre, filling new corners with `fill`. Bilinear. */
export function rotateGray(g: Gray, deg: number, fill = 255): Gray {
  if (deg === 0) return g;
  const t = (-deg * Math.PI) / 180, sin = Math.sin(t), cos = Math.cos(t);
  const out = makeGray(g.w, g.h, fill), cx = g.w / 2, cy = g.h / 2;
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const sx = (x - cx) * cos - (y - cy) * sin + cx, sy = (x - cx) * sin + (y - cy) * cos + cy;
    const x0 = Math.floor(sx), y0 = Math.floor(sy);
    if (x0 < 0 || y0 < 0 || x0 >= g.w - 1 || y0 >= g.h - 1) continue;
    const fx = sx - x0, fy = sy - y0, i = y0 * g.w + x0;
    out.data[y * g.w + x] = g.data[i] * (1 - fx) * (1 - fy) + g.data[i + 1] * fx * (1 - fy) + g.data[i + g.w] * (1 - fx) * fy + g.data[i + g.w + 1] * fx * fy;
  }
  return out;
}

/** Trims near-uniform bars (phone status bars, letterbox, empty margins) from every edge, keeping a small margin. Never crops below 40% of either side. */
export function cropBorders(g: Gray, margin = 6): Gray {
  const { w, h, data } = g;
  const rowFlat = (y: number) => { let lo = 255, hi = 0; for (let x = 0; x < w; x++) { const v = data[y * w + x]; if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo < 18; };
  const colFlat = (x: number) => { let lo = 255, hi = 0; for (let y = 0; y < h; y++) { const v = data[y * w + x]; if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo < 18; };
  let top = 0, bottom = h - 1, left = 0, right = w - 1;
  while (top < bottom && rowFlat(top)) top++;
  while (bottom > top && rowFlat(bottom)) bottom--;
  while (left < right && colFlat(left)) left++;
  while (right > left && colFlat(right)) right--;
  top = Math.max(0, top - margin); left = Math.max(0, left - margin); bottom = Math.min(h - 1, bottom + margin); right = Math.min(w - 1, right + margin);
  const nw = right - left + 1, nh = bottom - top + 1;
  if (nw < w * 0.4 || nh < h * 0.4 || (nw === w && nh === h)) return g;
  const out = makeGray(nw, nh);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) out.data[y * nw + x] = data[(top + y) * w + left + x];
  return out;
}

export interface OcrPass { label: "A-adaptive" | "B-clahe" | "C-inverted"; gray: Gray }
export interface PreparedPasses { passes: OcrPass[]; triage: Triage; skew: number; scale: number }

/** Pure pipeline on a grey image already at working size. Throws `VisionRejected` when the picture cannot be read reliably. */
export class VisionRejected extends Error {}

export function buildPasses(source: Gray): PreparedPasses {
  const t = triage(source);
  if (t.verdict === "unreadable") throw new VisionRejected(t.message);
  let g = cropBorders(source);
  const skew = estimateSkew(g);
  if (skew !== 0) g = rotateGray(g, skew, t.dark ? 0 : 255);
  // Dark-mode screenshots (light text on dark): read the inverse as the main pass so text is dark on light.
  const base = t.dark ? invert(g) : g;
  const passes: OcrPass[] = [
    { label: "A-adaptive", gray: sauvola(unsharp(base, 0.8, 1)) },
    { label: "B-clahe", gray: unsharp(clahe(base), 1.0, 1) },
  ];
  if (t.dark) passes.push({ label: "C-inverted", gray: sauvola(g) });
  return { passes, triage: t, skew, scale: 1 };
}

// ───────── canvas wrapper (browser only) ─────────

const MAX_PIXELS = 16_000_000;

/** A canvas on the page or in a worker. */
function canvasOf(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document === "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  return c;
}
const pngOf = (c: HTMLCanvasElement | OffscreenCanvas) => "convertToBlob" in c ? c.convertToBlob({ type: "image/png" }) : new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Couldn't prepare the image."))), "image/png"));

/** Decodes, upscales small screenshots 2x-3x (bicubic-quality canvas smoothing), runs the pipeline and returns PNG blobs per pass. */
export async function preprocessForOcr(source: Blob, rotate: 0 | 90 | 180 | 270 = 0): Promise<{ passes: { label: OcrPass["label"]; blob: Blob }[]; triage: Triage; skew: number; scale: number; width: number; height: number; warnings: string[] }> {
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(source, { imageOrientation: "from-image" }); } catch { bmp = await createImageBitmap(source); }
  try {
    const long = Math.max(bmp.width, bmp.height);
    const retake = retakeMessage(assessCapture({ sharpness: Infinity, contrast: Infinity, skew: 0, longSide: long }));
    if (retake) throw new VisionRejected(retake);
    // < 1200 px wide: upscale 2x (3x when tiny) so small receipt fonts become several pixels tall.
    let scale = bmp.width < 600 ? 3 : bmp.width < 1200 ? 2 : long > 2400 ? 2400 / long : 1;
    scale = Math.min(scale, Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)));
    const sw = Math.round(bmp.width * scale), sh = Math.round(bmp.height * scale);
    const swap = rotate === 90 || rotate === 270;
    const w = swap ? sh : sw, h = swap ? sw : sh;
    const canvas = canvasOf(w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.translate(w / 2, h / 2); ctx.rotate((rotate * Math.PI) / 180); ctx.drawImage(bmp, -sw / 2, -sh / 2, sw, sh);
    const img = ctx.getImageData(0, 0, w, h);
    const gray = makeGray(w, h);
    for (let i = 0, p = 0; i < gray.data.length; i++, p += 4) gray.data[i] = (img.data[p] * 299 + img.data[p + 1] * 587 + img.data[p + 2] * 114) / 1000;
    const prepared = buildPasses(gray);
    const passes = [];
    for (const p of prepared.passes) {
      const c = canvasOf(p.gray.w, p.gray.h);
      const cx = c.getContext("2d") as CanvasRenderingContext2D;
      const out = cx.createImageData(p.gray.w, p.gray.h);
      for (let i = 0, q = 0; i < p.gray.data.length; i++, q += 4) { out.data[q] = out.data[q + 1] = out.data[q + 2] = p.gray.data[i]; out.data[q + 3] = 255; }
      cx.putImageData(out, 0, 0);
      passes.push({ label: p.label, blob: await pngOf(c) });
    }
    return { passes, triage: prepared.triage, skew: prepared.skew, scale, width: w, height: h, warnings: qualityWarnings(prepared.triage, prepared.skew, long) };
  } finally { bmp.close(); }
}
