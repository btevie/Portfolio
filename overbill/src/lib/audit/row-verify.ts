/**
 * Row-level verification: quantity × unit price against the line total, and figures that sit in the wrong column.
 * Exact integer minor units, no tolerance. Nothing here changes a figure: it only names the rows to look at.
 */
import { mulMinor, toMinor } from "../engine/minor";
import { D } from "./money";

export interface Row { description?: string; quantity: string; unitPrice: string; total: string }
export interface RowCheck { ok: boolean; expectedMinor: bigint; /** stated − expected */ gapMinor: bigint }

export function rowCheck(l: Row, currency: string): RowCheck {
  const expectedMinor = mulMinor(l.quantity, l.unitPrice, currency), gapMinor = toMinor(l.total, currency) - expectedMinor;
  return { ok: gapMinor === BigInt(0), expectedMinor, gapMinor };
}

export type SwapKind = "unit_total" | "qty_total" | "cross_row_total" | "qty_unit";
export interface ColumnSwap {
  kind: SwapKind;
  /** 0-based line indexes. */
  rows: number[];
  /** True when the figures prove it: the arithmetic only works with the two swapped. False is a shape that looks odd next to the other rows. */
  certain: boolean;
  message: string;
}

const ONE = BigInt(100);
const whole = (v: string) => D(v).isInteger();

export function detectColumnSwaps(lines: readonly Row[], currency: string): ColumnSwap[] {
  const out: ColumnSwap[] = [], zero = BigInt(0), m = (v: string) => toMinor(v, currency);
  const failing: number[] = [];
  lines.forEach((l, i) => {
    if (rowCheck(l, currency).ok) return;
    failing.push(i);
    const q = m(l.quantity), u = m(l.unitPrice), t = m(l.total);
    if (q === zero || u === zero || t === zero || u === t) return;
    const one = toMinor("1", currency) || ONE;
    if (q !== one && mulMinor(l.quantity, l.total, currency) === u)
      out.push({ kind: "unit_total", rows: [i], certain: true, message: `Line ${i + 1}: the unit price and line total look swapped (${l.quantity} × ${l.total} = ${l.unitPrice}).` });
    else if (u !== one && q !== t && mulMinor(l.total, l.unitPrice, currency) === q)
      out.push({ kind: "qty_total", rows: [i], certain: true, message: `Line ${i + 1}: the quantity and line total look swapped (${l.total} × ${l.unitPrice} = ${l.quantity}).` });
  });
  // Two rows that each hold the other's total: a column that slid by a row.
  const used = new Set<number>(out.flatMap((s) => s.rows));
  for (let a = 0; a < failing.length; a++) for (let b = a + 1; b < failing.length; b++) {
    const i = failing[a], j = failing[b], x = lines[i], y = lines[j];
    if (used.has(i) || used.has(j) || m(x.total) === m(y.total)) continue;
    if (rowCheck({ ...x, total: y.total }, currency).ok && rowCheck({ ...y, total: x.total }, currency).ok) {
      used.add(i); used.add(j);
      out.push({ kind: "cross_row_total", rows: [i, j], certain: true, message: `Lines ${i + 1} and ${j + 1} hold each other's line total (${x.total} and ${y.total}).` });
    }
  }
  // Quantity and unit price multiply the same either way round, so only the other rows can show it: they count in whole numbers and price in cents.
  const usual = (l: Row) => whole(l.quantity) && !whole(l.unitPrice);
  if (lines.filter(usual).length >= 2) lines.forEach((l, i) => {
    const q = D(l.quantity), u = D(l.unitPrice);
    if (!whole(l.quantity) && /[.,]\d\d$/.test(l.quantity) && whole(l.unitPrice) && u.gt(0) && u.lte(20) && q.gt(u))
      out.push({ kind: "qty_unit", rows: [i], certain: false, message: `Line ${i + 1}: ${l.quantity} × ${l.unitPrice} reads the other way round from the other lines. Check which is the quantity.` });
  });
  return out;
}
