import type { ExtractedInvoice, FieldKey } from "./types";

export interface Segment { text: string; field?: string; unsure?: boolean }

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function amountPattern(v: string): string | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(v);
  if (!m || Number(v) === 0) return null;
  const int = m[1].replace(/\B(?=(\d{3})+(?!\d))/g, "[.,' ]?"), frac = (m[2] ?? "").padEnd(2, "0");
  return `(?<![\\d.,])(?<![-−](?:[€$£]|[A-Z]{3} ?)?)${int}${/^0+$/.test(frac) ? `(?:[.,]${frac})?` : `[.,]${frac}`}(?![\\d]|[.,]\\d)`;
}
function datePattern(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [, y, mo, d] = m, dn = Number(d), mn = Number(mo), name = MONTHS[mn - 1];
  if (!name) return esc(iso); // not a real month: only the text as written can match
  const D = `0?${dn}`, M = `0?${mn}`, N = `(?:${name}|${name.slice(0, 3)})\\.?`;
  return [`${y}-${mo}-${d}`, `${D}[-/.]${M}[-/.]${y}`, `${M}/${D}/${y}`, `${D}\\s+${N}\\s+${y}`, `${N}\\s+${D},?\\s+${y}`].map((p) => `(?<!\\d)(?:${p})(?!\\d)`).join("|");
}

/** Splits source text where the extracted figures appear, so the person can compare them. A value that is not found is listed, never guessed. */
export function markSource(text: string, e: ExtractedInvoice): { segments: Segment[]; missing: string[] } {
  const unsure = new Set<FieldKey>(e.lowConfidence);
  const wanted: [string, string | null, boolean, string][] = [
    ["Vendor", e.vendorName ? esc(e.vendorName) : null, unsure.has("vendorName"), e.vendorName],
    ["Invoice number", e.number ? esc(e.number) : null, unsure.has("number"), e.number],
    ["Invoice date", datePattern(e.date), unsure.has("date"), e.date],
    ["Due date", datePattern(e.dueDate), unsure.has("dueDate"), e.dueDate],
    ["Total", amountPattern(e.total), unsure.has("total"), e.total],
    ["Tax", amountPattern(e.taxAmount), false, e.taxAmount],
    ...e.lines.slice(0, 50).map((l, n): [string, string | null, boolean, string] => [`Line ${n + 1}`, amountPattern(l.total), false, l.total]),
  ];
  const hits: { start: number; end: number; field: string; unsure: boolean }[] = [], missing: string[] = [];
  for (const [field, pattern, low, value] of wanted) {
    if (!pattern) continue;
    const all = [...text.matchAll(new RegExp(pattern, "gi"))];
    // Totals are usually printed after the lines, so take the last free match for them.
    if (field === "Total") all.reverse();
    const free = all.find((m) => !hits.some((h) => m.index < h.end && m.index + m[0].length > h.start));
    if (free) hits.push({ start: free.index, end: free.index + free[0].length, field, unsure: low });
    else if (!all.length) missing.push(`${field} (${value})`);
  }
  const segments: Segment[] = [];
  let at = 0;
  for (const h of hits.sort((a, b) => a.start - b.start)) {
    if (h.start > at) segments.push({ text: text.slice(at, h.start) });
    segments.push({ text: text.slice(h.start, h.end), field: h.field, unsure: h.unsure });
    at = h.end;
  }
  if (at < text.length) segments.push({ text: text.slice(at) });
  return { segments, missing };
}
