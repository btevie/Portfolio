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

/** The line of the source a field was read from, split so the matched value can be marked. */
export interface FieldSnippet { before: string; match: string; after: string; unsure: boolean }
const FIELD_LABEL: Partial<Record<FieldKey, string>> = { vendorName: "Vendor", number: "Invoice number", date: "Invoice date", dueDate: "Due date", total: "Total" };
const SNIPPET_CHARS = 160;

/**
 * Shows where one extracted value sits in the text it was read from: the single line that holds it, with the value split out.
 * `field` is a form field ("total") or a line ("line:2" = the second line item). Null when the value is not found word for word,
 * so nothing is ever shown as a source that was not one.
 */
export function sourceSnippet(text: string, e: ExtractedInvoice, field: FieldKey | `line:${number}`): FieldSnippet | null {
  const label = field.startsWith("line:") ? `Line ${Number(field.slice(5)) + 1}` : FIELD_LABEL[field as FieldKey];
  if (!label || !text) return null;
  const { segments } = markSource(text, e);
  let at = 0;
  for (const s of segments) {
    const start = at; at += s.text.length;
    if (s.field !== label) continue;
    const from = text.lastIndexOf("\n", start - 1) + 1, nl = text.indexOf("\n", at), to = nl === -1 ? text.length : nl;
    const clip = (t: string, keep: "start" | "end") => (t.length > SNIPPET_CHARS ? (keep === "end" ? `…${t.slice(-SNIPPET_CHARS)}` : `${t.slice(0, SNIPPET_CHARS)}…`) : t);
    return { before: clip(text.slice(from, start), "end"), match: s.text, after: clip(text.slice(at, to), "start"), unsure: s.unsure ?? false };
  }
  return null;
}

/** The line of `text` that states the ISO date in any common written form, or null. */
export function datesInText(text: string, iso: string): string | null {
  const p = datePattern(iso);
  if (!p) return null;
  const m = new RegExp(p, "i").exec(text);
  if (!m) return null;
  const from = text.lastIndexOf("\n", m.index - 1) + 1, nl = text.indexOf("\n", m.index);
  return text.slice(from, nl === -1 ? text.length : nl).trim();
}
