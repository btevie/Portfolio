import { D } from "../audit/money";
import { fuseReadings } from "../engine/belief";
import { looseRead } from "./loose";
import { scoreOcr } from "./ocr-clean";
import { clusterRows, type OcrWord } from "./ocr-layout";

/**
 * Fuses several OCR reads of the same image (adaptive-binarised, CLAHE+unsharp, inverted). Whole reads are ranked by word confidence,
 * recognisable content and whether the numbers add up; then, row by row, a row from another read replaces the best read's row only
 * when it is clearly more confident or is the one whose qty x price = total reconciles.
 */
export interface Hypothesis { label: string; text: string; words: OcrWord[] }

export const meanConfidence = (words: OcrWord[]): number => {
  const c = words.map((w) => w.conf).filter((v): v is number => typeof v === "number");
  return c.length ? c.reduce((a, b) => a + b, 0) / c.length : 50;
};

const CENT = D("0.015");
const money = (s: string) => { const t = s.replace(/[€$£\s]/g, ""); const n = /,\d{1,2}$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, ""); return /^\d+(\.\d+)?$/.test(n) ? D(n) : null; };

/** 0..1: how self-consistent the numbers in this text are (lines qty x unit = total, and lines add up to the stated total). */
export function consistency(text: string, cur = "EUR"): number {
  let r;
  try { r = looseRead(text, cur); } catch { return 0; }
  if (!r.lines.length || r.totalOnly) return 0;
  let ok = 0, checked = 0, sum = D(0);
  for (const l of r.lines) {
    const t = money(String(l.total ?? "")), q = money(String(l.quantity ?? "")), u = money(String(l.unitPrice ?? ""));
    if (t) sum = sum.plus(t);
    if (t && q && u) { checked++; if (q.times(u).minus(t).abs().lte(CENT)) ok++; }
  }
  const lineScore = checked ? ok / checked : 0.5;
  const total = r.total ? money(r.total) : null;
  const net = sum.minus(money(r.discounts ?? "") ?? 0);
  const totalScore = total ? ([net, net.plus(money(r.taxAmount ?? "") ?? 0)].some((x) => x.minus(total).abs().lte(CENT)) ? 1 : 0) : 0.3;
  return lineScore * 0.5 + totalScore * 0.5;
}

interface Row { text: string; conf: number; key: string }
const rowsFor = (words: OcrWord[]): Row[] => clusterRows(words.filter((w) => w.text.trim())).map((r) => ({
  text: r.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim(), conf: meanConfidence(r), key: r.map((w) => w.text).join(" ").toLowerCase().replace(/[^a-z]+/g, ""),
})).filter((r) => r.text);

const bigrams = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1); return m; };
function dice(a: string, b: string): number {
  if (a.length < 3 || b.length < 3) return a === b && a ? 1 : 0;
  const x = bigrams(a), y = bigrams(b); let inter = 0;
  for (const [k, v] of x) inter += Math.min(v, y.get(k) ?? 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}

export interface Fused { text: string; chosen: string; notes: string[]; words: OcrWord[]; /** Rows whose amount the reads contradict each other on. */ disputed: string[] }

/** The amount at the end of a row in minor units, or null. */
const endAmount = (row: string): string | null => {
  const m = /(?:^|\s)[€$£]?\s?(-?\d[\d.,]*[.,]\d{2})\s?(?:[€$£]|EUR|USD|GBP)?\s*$/.exec(row);
  const v = m ? money(m[1].replace(/^-/, "")) : null;
  return v ? `${m![1].startsWith("-") ? "-" : ""}${v.times(100).toFixed(0)}` : null;
};

export function fuseHypotheses(hyps: Hypothesis[], cur = "EUR"): Fused {
  const usable = hyps.filter((h) => h.text.trim());
  if (!usable.length) return { text: "", chosen: "", notes: [], words: [], disputed: [] };
  const rank = (h: Hypothesis) => scoreOcr(h.text) + meanConfidence(h.words) * 0.4 + consistency(h.text, cur) * 40;
  const ranked = [...usable].sort((a, b) => rank(b) - rank(a));
  const best = ranked[0];
  if (ranked.length === 1) return { text: best.text, chosen: best.label, notes: [], words: best.words, disputed: [] };

  const base = rowsFor(best.words);
  if (!base.length) return { text: best.text, chosen: best.label, notes: [], words: best.words, disputed: [] };
  const others = ranked.slice(1).map((h) => rowsFor(h.words));
  let swapped = 0;
  const disputed: string[] = [];
  const fusedRows = base.map((row) => {
    if (!/\d/.test(row.text)) return row;
    // Every read's amount for this row is weighed. A read that has the same amount on any similar row agrees: look-alike rows ("seat 1", "seat 2") must not dispute each other.
    const mine = endAmount(row.text);
    if (mine !== null) {
      const readings = [{ value: mine, weight: row.conf }];
      for (const rows of others) {
        const like = rows.map((r) => ({ r, d: dice(row.key, r.key), v: endAmount(r.text) })).filter((x) => x.d >= 0.6 && x.v !== null).sort((a, b) => b.d - a.d);
        const same = like.find((x) => x.v === mine) ?? like[0];
        if (same) readings.push({ value: same.v!, weight: same.r.conf });
      }
      // The row is left as the best read has it and named for the person: two readings are never blended into a third.
      if (new Set(readings.map((x) => x.value)).size > 1 && fuseReadings(readings).verdict === "review") { disputed.push(row.text); return row; }
    }
    let pick = row;
    for (const rows of others) {
      const m = rows.map((r) => ({ r, d: dice(row.key, r.key) })).sort((a, b) => b.d - a.d)[0];
      if (!m || m.d < 0.6 || m.r.text === row.text) continue;
      if (m.r.conf > pick.conf + 12) pick = m.r;
    }
    if (pick !== row) swapped++;
    return pick;
  });
  const fusedText = fusedRows.map((r) => r.text).join("\n");
  // The fusion must not make things worse: keep it only if its numbers are at least as self-consistent as the best single read.
  if (swapped && consistency(fusedText, cur) >= consistency(best.text, cur)) return { text: fusedText, chosen: `${best.label}+fusion`, notes: [`${swapped} row${swapped === 1 ? "" : "s"} taken from a second read of the image because it was clearer.`], words: best.words, disputed };
  return { text: best.text, chosen: best.label, notes: [], words: best.words, disputed };
}

/**
 * Whether one read of an image is already good enough that the extra preprocessing passes (each a full Tesseract run, the slowest
 * step in the app) can be skipped. Deliberately strict: the read must be confident, readable, AND every checkable line and the stated
 * total must reconcile exactly (consistency 1). A read that merely looks clean, or has nothing checkable, still gets the full ensemble.
 */
export const FAST_PATH_MIN_CONFIDENCE = 85;
export function firstReadIsSufficient(h: Hypothesis, goodEnough: number, cur = "EUR"): boolean {
  return meanConfidence(h.words) >= FAST_PATH_MIN_CONFIDENCE && scoreOcr(h.text) >= goodEnough && consistency(h.text, cur) === 1;
}
