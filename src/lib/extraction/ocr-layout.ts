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

function rowsOf(words: OcrWord[]): string[] {
  if (!words.length) return [];
  const h = median(words.map((w) => w.y1 - w.y0)) || 12;
  const sorted = [...words].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const rows: OcrWord[][] = [];
  let yc = -Infinity;
  for (const w of sorted) {
    const c = (w.y0 + w.y1) / 2;
    if (!rows.length || c - yc > h * 0.6) { rows.push([w]); yc = c; } else { const r = rows[rows.length - 1]; r.push(w); yc = (yc * (r.length - 1) + c) / r.length; }
  }
  return rows.map((r) => {
    r.sort((a, b) => a.x0 - b.x0);
    let out = r[0].text;
    for (let i = 1; i < r.length; i++) out += (r[i].x0 - r[i - 1].x1 > h * 1.2 ? "  " : " ") + r[i].text;
    return out.trim();
  }).filter(Boolean);
}

/** Rows in reading order: the left column top to bottom, then the right column. */
export function columnRows(words: OcrWord[]): string[] {
  const clean = words.filter((w) => w.text.trim() && (w.conf === undefined || w.conf >= 35));
  const gutter = findGutter(clean);
  if (gutter === null) return rowsOf(clean);
  return [...rowsOf(clean.filter((w) => (w.x0 + w.x1) / 2 <= gutter)), ...rowsOf(clean.filter((w) => (w.x0 + w.x1) / 2 > gutter))];
}
