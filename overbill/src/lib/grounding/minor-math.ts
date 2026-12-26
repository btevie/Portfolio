import { fromMinor, mulMinor, toMinor } from "../engine/minor";

/**
 * Arithmetic on what a model or a reader reported is done here, in integer minor units, and never taken from the model.
 * A stated figure that disagrees with the recomputed one is a mismatch to show, not a number to pick.
 */
export interface ReportedInvoice { currency: string; lines: { quantity: string; unitPrice: string; total: string }[]; discounts?: string; taxAmount?: string; total?: string }
export interface MathMismatch { field: string; stated: string; computed: string }
export interface MathCheck { ok: boolean; lineTotals: string[]; itemsSum: string; computedTotal: string; mismatches: MathMismatch[] }

const Z = BigInt(0);

/** Σ of decimal strings in the currency's minor unit, as a decimal string. */
export function sumMinor(values: readonly string[], currency: string): string {
  return fromMinor(values.reduce((a, v) => a + toMinor(v, currency), Z), currency);
}

/** qty × price per line (one rounding each), the sum of the stated line totals, and total = lines − discounts + tax. Every difference is listed. */
export function checkMinorMath(inv: ReportedInvoice, tolerance = BigInt(1)): MathCheck {
  const c = inv.currency, mism: MathMismatch[] = [];
  const abs = (n: bigint) => (n < Z ? -n : n);
  inv.lines.forEach((l, i) => {
    const calc = mulMinor(l.quantity, l.unitPrice, c), stated = toMinor(l.total, c);
    if (abs(calc - stated) > tolerance) mism.push({ field: `line ${i + 1}`, stated: l.total, computed: fromMinor(calc, c) });
  });
  const items = inv.lines.reduce((a, l) => a + toMinor(l.total, c), Z);
  const computed = items - toMinor(inv.discounts ?? "0", c) + toMinor(inv.taxAmount ?? "0", c);
  if (inv.total !== undefined && inv.total !== "" && abs(computed - toMinor(inv.total, c)) > tolerance) mism.push({ field: "total", stated: inv.total, computed: fromMinor(computed, c) });
  return { ok: mism.length === 0, lineTotals: inv.lines.map((l) => fromMinor(mulMinor(l.quantity, l.unitPrice, c), c)), itemsSum: fromMinor(items, c), computedTotal: fromMinor(computed, c), mismatches: mism };
}

/** Variance between two stated amounts, exact. Positive when `billed` is higher. */
export const varianceMinor = (billed: string, expected: string, currency: string): string => fromMinor(toMinor(billed, currency) - toMinor(expected, currency), currency);
