import { normalizeDescription } from "../audit/normalize";
import type { InvoiceLineItem } from "../types";

/** Position as fractions of the page (0–1), so it survives any zoom. */
export interface Box { page: number; x: number; y: number; w: number; h: number }
export interface Row { text: string; box: Box }

/** Matches each invoice line to the row of the document that holds its description (and preferably its amount). Each row is used once, so repeated lines get separate boxes. */
export function matchLines(rows: Row[], lines: InvoiceLineItem[]): Record<string, Box> {
  const used = new Set<number>();
  const out: Record<string, Box> = {};
  const digits = (s: string) => s.replace(/\D/g, "");
  for (const line of lines) {
    const want = normalizeDescription(line.description);
    if (want.length < 3) continue;
    const hits = rows.map((r, i) => ({ r, i })).filter(({ r, i }) => !used.has(i) && normalizeDescription(r.text).includes(want));
    const hit = hits.find(({ r }) => digits(r.text).includes(digits(line.total))) ?? hits[0];
    if (hit) { used.add(hit.i); out[line.id] = hit.r.box; }
  }
  return out;
}

export type FieldBoxKey = "number" | "date" | "dueDate" | "total" | "vendor";
const digitsOf = (s: string) => s.replace(/\D/g, "");
/**
 * Boxes for the header figures, found by the same rule as lines: a row that holds the value word for word. A date matches on its digits, a total on its
 * amount's digits; the last row holding the total wins, because totals are printed after the lines. Nothing found means no box, never a guess.
 */
export function matchFields(rows: Row[], inv: { number: string; date: string; dueDate: string; total: string; vendorName: string }): Partial<Record<FieldBoxKey, Box>> {
  const out: Partial<Record<FieldBoxKey, Box>> = {};
  const find = (ok: (t: string) => boolean, last = false) => { const hits = rows.filter((r) => ok(r.text)); return (last ? hits[hits.length - 1] : hits[0])?.box; };
  const set = (k: FieldBoxKey, b: Box | undefined) => { if (b) out[k] = b; };
  if (inv.number.trim().length >= 3) set("number", find((t) => normalizeDescription(t).includes(normalizeDescription(inv.number))));
  if (inv.vendorName.trim().length >= 3) set("vendor", find((t) => normalizeDescription(t).includes(normalizeDescription(inv.vendorName))));
  const day = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? new RegExp(`(?:${m[1]}-${m[2]}-${m[3]}|0?${+m[3]}[-/.]0?${+m[2]}[-/.]${m[1]}|0?${+m[2]}/0?${+m[3]}/${m[1]})`) : null; };
  const d = day(inv.date), due = day(inv.dueDate);
  if (d) set("date", find((t) => d.test(t) && !/due|vervaldatum/i.test(t)));
  if (due) set("dueDate", find((t) => due.test(t) && /due|vervaldatum|pay/i.test(t)) ?? (inv.dueDate !== inv.date ? find((t) => due.test(t)) : undefined));
  const td = digitsOf(inv.total);
  if (td.length >= 3) set("total", find((t) => /total|totaal|due|amount|te betalen|balance/i.test(t) && digitsOf(t).includes(td), true));
  return out;
}
