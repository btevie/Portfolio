import { fromMinor, toMinor } from "../../engine/minor";
import type { Invoice } from "../../types";
import { D, Decimal } from "../money";

export interface TaxRoundingRead {
  /** "exact": matches rounding once per invoice or per rate. "per_line": matches rounding each line. "variance": one minor unit away. "none": not rounding. */
  kind: "exact" | "per_line" | "variance" | "none";
  invoiceLevel: string;
  perLine: string;
}

/** Compares the stated tax, in the currency's own minor units, with both ways of rounding it. */
export function taxRounding(inv: Invoice, lines: { total: string; rate: string }[], gross: Decimal, inclusive: boolean): TaxRoundingRead {
  const cur = inv.currency, discount = D(inv.discounts);
  // Each line carries its share of an invoice-wide discount, as the invoice-level sum does.
  const taxable = (total: Decimal) => total.minus(gross.isZero() ? D(0) : discount.times(total).div(gross));
  const tax = (base: Decimal, rate: string) => (inclusive ? base.times(D(rate)).div(D(100).plus(D(rate))) : base.times(D(rate)).div(100));
  const round = (v: Decimal) => toMinor(v.toFixed(10), cur);
  const byRate = new Map<string, Decimal>();
  let perLine = BigInt(0);
  for (const l of lines) {
    const rate = D(l.rate).toString(), t = tax(taxable(D(l.total)), rate);
    byRate.set(rate, (byRate.get(rate) ?? D(0)).plus(t));
    perLine += round(t);
  }
  const exactSum = [...byRate.values()].reduce((a, v) => a.plus(v), D(0));
  const invoiceLevel = round(exactSum), perRate = [...byRate.values()].reduce((a, v) => a + round(v), BigInt(0));
  const stated = toMinor(inv.taxAmount, cur);
  const gap = (n: bigint) => (stated > n ? stated - n : n - stated);
  const kind = gap(invoiceLevel) === BigInt(0) || gap(perRate) === BigInt(0) ? "exact"
    : gap(perLine) === BigInt(0) ? "per_line"
      : gap(invoiceLevel) === BigInt(1) || gap(perRate) === BigInt(1) || gap(perLine) === BigInt(1) ? "variance" : "none";
  return { kind, invoiceLevel: fromMinor(invoiceLevel, cur), perLine: fromMinor(perLine, cur) };
}
