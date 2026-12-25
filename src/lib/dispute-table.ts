import { D, formatMoney } from "./audit/money";
import { amountOf } from "./proof";
import type { AuditFinding, Currency } from "./types";

export interface CompareRow { item: string; billed: string; expected: string; delta: string }

const MAX_ITEM = 48;
const clip = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > MAX_ITEM ? `${t.slice(0, MAX_ITEM - 1)}…` : t; };

/**
 * One row of "Billed vs Expected vs Delta" for a finding. When both figures are plain amounts the delta is computed here, exactly,
 * so the table can never disagree with its own columns; otherwise the rule's own difference text is used as written.
 */
export function compareRow(f: Pick<AuditFinding, "title" | "actual" | "expected" | "difference">, currency: Currency, item?: string): CompareRow {
  const billed = amountOf(f.actual), expected = amountOf(f.expected);
  return {
    item: clip(item || f.title),
    billed: f.actual, expected: f.expected,
    delta: billed && expected ? formatMoney(billed.minus(expected), currency, { signed: true }) : (f.difference && f.difference !== "—" ? f.difference : "n/a"),
  };
}

/**
 * The comparison as short labelled lines. Padded columns only line up in a fixed-width font, and most mail apps
 * (above all on a phone) are not one, so each figure gets its own line.
 */
export function comparisonTable(rows: CompareRow[]): string[] {
  return rows.flatMap((r, i) => [...(i ? [""] : []), `${r.item}:`, `  Billed: ${r.billed}`, `  Expected: ${r.expected}`, `  Difference: ${r.delta}`]);
}

/** Sum of the plain-amount deltas, or null when any row is not a plain amount (the rows are then not additive). */
export function deltaTotal(rows: CompareRow[], currency: Currency): string | null {
  let t = D(0);
  for (const r of rows) { const d = amountOf(r.delta); if (!d) return null; t = t.plus(d); }
  return formatMoney(t, currency, { signed: true });
}
