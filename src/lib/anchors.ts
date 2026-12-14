import { D } from "@/lib/audit/money";
import type Decimal from "decimal.js";

/**
 * Reference anchors (contrast effect): a number reads differently next to a comparison.
 * Everything here is display-only. It never changes a stored amount, and every money figure stays exact to the cent.
 */

/** Typical contingency recovery firms keep a quarter to a third. 30% is the illustrative middle, labelled as typical wherever shown. */
export const TYPICAL_CONTINGENCY_RATE = "0.30";
export const TYPICAL_CONTINGENCY_LABEL = "30%";

/** What a percentage-of-recovery firm would keep, rounded to the cent. Overbill's own cut is always exactly zero. */
export function contingencyFee(recovered: Decimal.Value, rate: Decimal.Value = TYPICAL_CONTINGENCY_RATE): Decimal {
  const amount = D(typeof recovered === "string" ? recovered : String(recovered));
  if (!amount.gt(0)) return D(0);
  return amount.times(String(rate)).toDecimalPlaces(2);
}

/** What you keep with Overbill versus with a typical contingency firm. */
export function keepAnchor(recovered: Decimal.Value): { keep: Decimal; keepWithFirm: Decimal; firmFee: Decimal; overbillFee: Decimal } {
  const keep = D(typeof recovered === "string" ? recovered : String(recovered));
  const firmFee = contingencyFee(keep);
  return { keep, keepWithFirm: keep.gt(0) ? keep.minus(firmFee) : D(0), firmFee, overbillFee: D(0) };
}

/** The slice of a bill that is in question, e.g. "3.2%". Null when the bill total is missing, zero, or smaller than the amount (no honest share). */
export function shareOfBill(atRisk: Decimal.Value, billTotal: Decimal.Value): string | null {
  const a = D(typeof atRisk === "string" ? atRisk : String(atRisk));
  const t = D(typeof billTotal === "string" ? billTotal : String(billTotal));
  if (!a.gt(0) || !t.gt(0) || a.gt(t)) return null;
  const pct = a.div(t).times(100);
  // Under 0.1% would read as "0.0%", so say so instead of rounding a real overcharge to nothing.
  if (pct.lt("0.1")) return "<0.1%";
  return `${pct.toDecimalPlaces(pct.gte(10) ? 0 : 1).toFixed(pct.gte(10) ? 0 : 1)}%`;
}
