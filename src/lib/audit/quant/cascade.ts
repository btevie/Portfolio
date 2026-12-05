import type { Invoice } from "../../types";
import { D, Decimal, str2, sum } from "../money";
import { isTaxInclusive } from "../rules/util";

export interface Cascade { base: string; fee: string; tax: string; total: string }

/** Percentage fees written on the bill ("Service fee 10%") grow with any inflated line. */
const percentFee = (inv: Invoice) => sum(inv.lineItems.filter((l) => l.kind === "fee").map((l) => D(/(\d+(?:[.,]\d+)?)\s*%/.exec(l.description)?.[1].replace(",", ".") ?? "0")));

/** A pre-tax overcharge plus the percentage fees and tax it drags with it. Tax-inclusive bills add no tax on top. */
export function cascadeOvercharge(inv: Invoice, excess: Decimal.Value, lineRate?: string): Cascade {
  const base = D(excess), fee = base.times(percentFee(inv)).div(100);
  const rate = isTaxInclusive(inv, D("0.02")) ? D(0) : D(lineRate ?? inv.taxRate ?? "0");
  const tax = base.plus(fee).times(rate).div(100);
  return { base: str2(base), fee: str2(fee), tax: str2(tax), total: str2(base.plus(fee).plus(tax)) };
}

export interface Waterfall { expected: string; overcharge: string; cascade: string; billed: string }

/** Splits a tax-inclusive amount at risk into the overcharge itself and the tax on it. expected + overcharge + cascade = billed. */
export function waterfall(inv: Invoice, atRisk: Decimal.Value): Waterfall {
  const billed = D(inv.total), risk = Decimal.max(0, Decimal.min(D(atRisk), billed));
  const net = billed.minus(D(inv.taxAmount));
  const taxPart = !isTaxInclusive(inv, D("0.02")) && net.gt(0) && D(inv.taxAmount).gt(0) ? D(str2(risk.times(D(inv.taxAmount)).div(billed))) : D(0);
  return { expected: str2(billed.minus(risk)), overcharge: str2(risk.minus(taxPart)), cascade: str2(taxPart), billed: str2(billed) };
}
