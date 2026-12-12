/**
 * Column-anchored line binding. A line item's figures are bound to the column whose heading they sit under (by horizontal position),
 * not by the order they appear in. A bill whose "Qty" cell is empty therefore keeps its unit price under "Unit price" instead of sliding left.
 * Works on OCR word boxes (pixels, any scale). Pure and exact: a row is "ok" only when quantity × unit price equals the line total to one
 * minor unit, in integer arithmetic; a figure that had to be worked out is listed in `derived`, never passed off as read.
 */
import { clusterRows, type OcrWord } from "./ocr-layout";
import { fromMinor, mulMinor, toMinor } from "../engine/minor";

export type Col = "description" | "quantity" | "unitPrice" | "total";
export interface Rect { x0: number; y0: number; x1: number; y1: number }
export interface BoundLine {
  description: string; quantity: string; unitPrice: string; total: string;
  /** quantity × unit price = total to one minor unit. */
  ok: boolean;
  /** Figures that were worked out from the other two rather than read. */
  derived: Col[];
  /** Figures that sat under no column heading, or two figures that fought for one column. */
  stray: string[];
  box: Rect;
  cells: Partial<Record<Col, Rect>>;
}
export interface Binding { header: Rect; anchors: Partial<Record<Col, Rect>>; lines: BoundLine[] }

const HEADERS: [Col, RegExp][] = [
  ["description", /^(?:description|item|items|omschrijving|beschrijving|product|service|details?|bezeichnung|artikel)$/i],
  ["quantity", /^(?:qty|quantity|aantal|hrs|hours|units?|menge|anzahl|pcs)$/i],
  ["unitPrice", /^(?:unit\s*price|price|rate|prijs|tarief|stukprijs|einzelpreis|unit\s*cost|per\s*unit|prijs\s*per\s*stuk)$/i],
  ["total", /^(?:amount|total|line\s*total|bedrag|totaal|betrag|gesamt|subtotal|extended)$/i],
];
const FOOTER = /^(?:sub\s*-?\s*total|subtotaal|total|totaal|grand\s*total|btw|vat|tax|gst|mwst|discount|korting|amount\s+due|balance|te\s+betalen|payment|shipping)\b/i;
const ZERO = BigInt(0);
const union = (a: Rect, b: Rect): Rect => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
const rectOf = (ws: OcrWord[]): Rect => ws.reduce<Rect>((r, w) => union(r, w), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

/** "1.234,56" / "1,234.56" / "€ 12,50" / "(5.00)" as a plain decimal string, or null when the token is not a figure. */
export function figure(raw: string): string | null {
  let t = raw.trim().replace(/[€$£¥]/g, "").replace(/\s+/g, "");
  const neg = /^\(.*\)$/.test(t) || t.startsWith("-") || t.startsWith("−");
  t = t.replace(/^[(\-−]+|\)$/g, "");
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const c = t.lastIndexOf(","), d = t.lastIndexOf(".");
  if (c >= 0 && d >= 0) t = c > d ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (c >= 0) t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  else if ((t.match(/\./g) ?? []).length > 1) t = t.replace(/\./g, "");
  return /^\d+(\.\d+)?$/.test(t) ? `${neg ? "-" : ""}${t}` : null;
}

/** Words of one row merged into cells where the gap is smaller than a character height, so "Unit" "price" is one heading. */
function cells(row: OcrWord[], h: number): { text: string; box: Rect; words: OcrWord[] }[] {
  const out: { text: string; box: Rect; words: OcrWord[] }[] = [];
  for (const w of [...row].sort((a, b) => a.x0 - b.x0)) {
    const last = out[out.length - 1];
    if (last && w.x0 - last.box.x1 <= h * 0.9) { last.text += ` ${w.text}`; last.box = union(last.box, w); last.words.push(w); }
    else out.push({ text: w.text, box: { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 }, words: [w] });
  }
  return out;
}

function findHeader(rows: OcrWord[][], h: number): { index: number; anchors: Partial<Record<Col, Rect>>; box: Rect } | null {
  for (let i = 0; i < rows.length; i++) {
    const anchors: Partial<Record<Col, Rect>> = {};
    for (const c of cells(rows[i], h)) { const hit = HEADERS.find(([col, re]) => !anchors[col] && re.test(c.text.trim().replace(/[:.]$/, ""))); if (hit) anchors[hit[0]] = c.box; }
    // A heading row names the description and at least one figure column, or it is just a sentence that happens to hold the word "total".
    if (anchors.description && (anchors.total || anchors.unitPrice) && Object.keys(anchors).length >= 3) return { index: i, anchors, box: rectOf(rows[i]) };
  }
  return null;
}

/** Overlap of two horizontal spans as a share of the narrower one, 0..1. */
const overlapX = (a: Rect, b: Rect) => { const o = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0); return o <= 0 ? 0 : o / Math.max(1, Math.min(a.x1 - a.x0, b.x1 - b.x0)); };

/** The column a figure sits under: the heading it overlaps most; failing that, the one whose right edge (figures are right-aligned) or centre is nearest, within a heading width. */
function columnFor(w: Rect, anchors: Partial<Record<Exclude<Col, "description">, Rect>>): Exclude<Col, "description"> | null {
  let best: [Exclude<Col, "description">, number] | null = null;
  for (const [col, a] of Object.entries(anchors) as [Exclude<Col, "description">, Rect][]) {
    const ov = overlapX(w, a), edge = Math.min(Math.abs(w.x1 - a.x1), Math.abs((w.x0 + w.x1) / 2 - (a.x0 + a.x1) / 2)), reach = Math.max(a.x1 - a.x0, 1);
    const score = ov > 0 ? 1000 * ov - edge : edge <= reach ? -edge : -Infinity;
    if (score > -Infinity && (!best || score > best[1])) best = [col, score];
  }
  return best?.[0] ?? null;
}

export function bindColumns(words: OcrWord[], currency = "EUR"): Binding | null {
  const clean = words.filter((w) => w.text.trim() && (w.conf === undefined || w.conf >= 35));
  if (clean.length < 8) return null;
  const h = median(clean.map((w) => w.y1 - w.y0)) || 12;
  const rows = clusterRows(clean);
  const head = findHeader(rows, h);
  if (!head) return null;
  const fig: Partial<Record<Exclude<Col, "description">, Rect>> = {};
  for (const c of ["quantity", "unitPrice", "total"] as const) if (head.anchors[c]) fig[c] = head.anchors[c];
  const lines: BoundLine[] = [];
  let prevBottom = head.box.y1;
  for (const row of rows.slice(head.index + 1)) {
    const text = row.map((w) => w.text).join(" ").trim();
    if (FOOTER.test(text)) break;
    const desc: OcrWord[] = [], got: Partial<Record<Exclude<Col, "description">, OcrWord>> = {}, stray: string[] = [];
    for (const w of row) {
      const v = figure(w.text), col = v === null ? null : columnFor(w, fig);
      if (v === null || col === null) { desc.push(w); continue; }
      // Inside the description column and under no figure heading's span: part of the name ("Plan 2026"), not a figure.
      if (head.anchors.description && overlapX(w, head.anchors.description) > 0.5 && overlapX(w, fig[col]!) === 0 && w.x1 < fig[col]!.x0) { desc.push(w); continue; }
      if (got[col]) { stray.push(w.text); continue; }
      got[col] = w;
    }
    const d = desc.sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(" ").replace(/\s+/g, " ").trim();
    const have = Object.keys(got).length;
    // A wrapped description: words only, right under the previous line.
    if (!have && d && lines.length && row[0].y0 - prevBottom < h * 1.8) { const p = lines[lines.length - 1]; p.description = `${p.description} ${d}`.trim(); p.box = union(p.box, rectOf(row)); prevBottom = Math.max(...row.map((w) => w.y1)); continue; }
    if (!have || !d) { if (have && !d) stray.push(...Object.values(got).map((w) => w!.text)); continue; }
    const rect = rectOf(row);
    const val = (c: Exclude<Col, "description">) => (got[c] ? figure(got[c]!.text) : null);
    let q = val("quantity"), u = val("unitPrice"), t = val("total");
    const derived: Col[] = [];
    if (u !== null && t !== null && q === null) { q = u === t ? "1" : null; if (q) derived.push("quantity"); }
    if (q !== null && t !== null && u === null && Number(q) > 0) { const n = toMinor(t, currency), qq = toMinor(q, currency); if (qq > ZERO && n % qq === ZERO) { u = fromMinor(n / qq, currency); derived.push("unitPrice"); } }
    if (q !== null && u !== null && t === null) { t = fromMinor(mulMinor(q, u, currency), currency); derived.push("total"); }
    if (t === null) { stray.push(...Object.values(got).map((w) => w!.text)); continue; }
    const ok = q !== null && u !== null && (() => { const diff = mulMinor(q!, u!, currency) - toMinor(t!, currency); return (diff < ZERO ? -diff : diff) <= BigInt(1); })();
    lines.push({
      description: d, quantity: q ?? "", unitPrice: u ?? "", total: t, ok, derived, stray, box: rect,
      cells: Object.fromEntries(Object.entries(got).map(([c, w]) => [c, { x0: w!.x0, y0: w!.y0, x1: w!.x1, y1: w!.y1 }])) as BoundLine["cells"],
    });
    prevBottom = rect.y1;
  }
  return lines.length ? { header: head.box, anchors: head.anchors, lines } : null;
}

/** The bound lines in the `description | qty | unit | total` form `parseText` reads. Lines without a full set of figures are left out: nothing is guessed into the text. */
export const boundLinesToText = (b: Binding): string[] => b.lines.filter((l) => l.quantity && l.unitPrice).map((l) => `${l.description} | ${l.quantity} | ${l.unitPrice} | ${l.total}`);

/** The reader's own text with its pipe-form item lines swapped for the column-bound ones. Header lines (vendor, dates, totals) are kept as they were. */
export const withBoundLines = (text: string, bound: readonly string[]): string => [...text.split("\n").filter((l) => !/\s\|\s/.test(l)), ...bound].join("\n");
