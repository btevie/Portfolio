/** Turns OCR word boxes into reading rows, keeping side-by-side columns apart (a statement on the left, a "please pay" panel on the right). */
export interface OcrWord { text: string; x0: number; y0: number; x1: number; y1: number; conf?: number }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** The x position of an empty vertical band between two columns, or null when the page is one column. */
export function findGutter(words: OcrWord[]): number | null {
  if (words.length < 20) return null;
  const width = Math.max(...words.map((w) => w.x1));
  const step = Math.max(2, Math.round(width / 300));
  const bins = Math.ceil(width / step) + 1;
  const used = new Uint16Array(bins);
  for (const w of words) for (let b = Math.floor(w.x0 / step); b <= Math.floor(w.x1 / step); b++) used[b]++;
  let best: { from: number; to: number } | null = null;
  let run = -1;
  for (let b = Math.floor(bins * 0.5); b <= Math.floor(bins * 0.9); b++) {
    if (used[b] === 0) { if (run < 0) run = b; if (!best || b - run > best.to - best.from) best = { from: run, to: b }; } else run = -1;
  }
  if (!best || (best.to - best.from + 1) * step < width * 0.03) return null;
  const mid = ((best.from + best.to) / 2) * step;
  const left = words.filter((w) => w.x1 <= mid).length, right = words.length - left;
  return left >= 8 && right >= 8 ? mid : null;
}

/** Vertical intersection-over-union of two boxes: 1 = same baseline band, 0 = no overlap. */
export function iouY(a: { y0: number; y1: number }, b: { y0: number; y1: number }): number {
  const inter = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (inter <= 0) return 0;
  return inter / (Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0));
}

/** Groups words into true horizontal rows by vertical overlap (IoU_y >= 0.45), not by line breaks, so a slightly raised price stays with its description. */
export function clusterRows(words: OcrWord[], minIoU = 0.45): OcrWord[][] {
  const sorted = [...words].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const rows: { words: OcrWord[]; y0: number; y1: number }[] = [];
  for (const w of sorted) {
    let best: (typeof rows)[number] | null = null, bestIoU = 0;
    for (let i = rows.length - 1; i >= 0 && i >= rows.length - 4; i--) { const v = iouY(w, rows[i]); if (v > bestIoU) { bestIoU = v; best = rows[i]; } }
    if (best && bestIoU >= minIoU) { best.words.push(w); const n = best.words.length; best.y0 = (best.y0 * (n - 1) + w.y0) / n; best.y1 = (best.y1 * (n - 1) + w.y1) / n; }
    else rows.push({ words: [w], y0: w.y0, y1: w.y1 });
  }
  return rows.map((r) => r.words.sort((a, b) => a.x0 - b.x0));
}

function rowsOf(words: OcrWord[]): string[] {
  if (!words.length) return [];
  const h = median(words.map((w) => w.y1 - w.y0)) || 12;
  return clusterRows(words).map((r) => {
    let out = r[0].text;
    for (let i = 1; i < r.length; i++) out += (r[i].x0 - r[i - 1].x1 > h * 1.2 ? "  " : " ") + r[i].text;
    return out.trim();
  }).filter(Boolean);
}

const PRICE = /^[€$£]?\(?-?\d[\d.,]*[.,]\d{2}\)?$/;

export interface PriceRow { description: string; price: string; y: number }

/**
 * Pairs each right-aligned price (x > 65% of the page width) with the description on the same horizontal baseline.
 * A price whose own row has no description joins the nearest description row it overlaps vertically; one with no match is left out, never guessed.
 */
export function priceRows(words: OcrWord[], pageWidth?: number): PriceRow[] {
  const clean = words.filter((w) => w.text.trim());
  if (!clean.length) return [];
  const width = pageWidth ?? Math.max(...clean.map((w) => w.x1));
  const rows = clusterRows(clean);
  const isPrice = (w: OcrWord) => w.x0 > width * 0.65 && PRICE.test(w.text.trim());
  const boxOf = (r: OcrWord[]) => ({ y0: Math.min(...r.map((w) => w.y0)), y1: Math.max(...r.map((w) => w.y1)) });
  const out: PriceRow[] = [];
  const orphanPrices: OcrWord[] = [];
  for (const r of rows) {
    const price = [...r].reverse().find(isPrice);
    const desc = r.filter((w) => w !== price && !(w.x0 > width * 0.65 && PRICE.test(w.text.trim()))).map((w) => w.text).join(" ").trim();
    if (price && desc) out.push({ description: desc, price: price.text.trim(), y: (r[0].y0 + r[0].y1) / 2 });
    else if (price) orphanPrices.push(price);
  }
  for (const p of orphanPrices) {
    const hit = rows.map((r) => ({ r, v: iouY(p, boxOf(r)) })).filter((x) => x.v >= 0.2 && !x.r.includes(p)).sort((a, b) => b.v - a.v)[0];
    const d = hit?.r.filter((w) => !isPrice(w)).map((w) => w.text).join(" ").trim();
    if (d && !out.some((o) => o.description === d)) out.push({ description: d, price: p.text.trim(), y: (p.y0 + p.y1) / 2 });
  }
  return out.sort((a, b) => a.y - b.y);
}

/** Rows in reading order: the left column top to bottom, then the right column. */
export function columnRows(words: OcrWord[]): string[] {
  const clean = words.filter((w) => w.text.trim() && (w.conf === undefined || w.conf >= 35));
  const gutter = findGutter(clean);
  if (gutter === null) return rowsOf(clean);
  return [...rowsOf(clean.filter((w) => (w.x0 + w.x1) / 2 <= gutter)), ...rowsOf(clean.filter((w) => (w.x0 + w.x1) / 2 > gutter))];
}
