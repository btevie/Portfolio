import { D, formatMoney } from "./audit/money";
import { amountOf } from "./proof";
import type { AuditFinding, Currency } from "./types";

export interface CompareRow { item: string; billed: string; expected: string; delta: string }

const MAX_ITEM = 48;
const clip = (s: string) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > MAX_ITEM ? `${t.slice(0, MAX_ITEM - 1)}…` : t; };

/**
 * One row of "Billed vs Expected vs Difference" for a finding. When both figures are plain amounts the delta is computed here, exactly,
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

/** Plain-text table with padded columns, so it reads the same in any mail client (no HTML, no tabs). */
export function comparisonTable(rows: CompareRow[]): string[] {
  if (!rows.length) return [];
  const head: CompareRow = { item: "Item", billed: "Billed", expected: "Expected", delta: "Difference" };
  const all = [head, ...rows], w = (k: keyof CompareRow) => Math.max(...all.map((r) => r[k].length));
  const widths = { item: w("item"), billed: w("billed"), expected: w("expected"), delta: w("delta") };
  const line = (r: CompareRow) => `${r.item.padEnd(widths.item)} | ${r.billed.padStart(widths.billed)} | ${r.expected.padStart(widths.expected)} | ${r.delta.padStart(widths.delta)}`;
  return [line(head), `${"-".repeat(widths.item)}-+-${"-".repeat(widths.billed)}-+-${"-".repeat(widths.expected)}-+-${"-".repeat(widths.delta)}`, ...rows.map(line)];
}

/** Sum of the plain-amount deltas, or null when any row is not a plain amount (the rows are then not additive). */
export function deltaTotal(rows: CompareRow[], currency: Currency): string | null {
  let t = D(0);
  for (const r of rows) { const d = amountOf(r.delta); if (!d) return null; t = t.plus(d); }
  return formatMoney(t, currency, { signed: true });
}
