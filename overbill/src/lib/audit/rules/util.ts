import { currencyDigits } from "../../engine/minor";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../../types";
import { D, str2, sum } from "../money";

type Base = Omit<AuditFinding, "id" | "invoiceId" | "amountAtRisk"> & { amountAtRisk?: string; key?: string };

export function makeFinding(inv: Invoice, b: Base): AuditFinding {
  const { key, amountAtRisk, ...rest } = b;
  const lineId = key ? inv.lineItems.find((l) => key === l.id || key.endsWith(`-${l.id}`))?.id : undefined;
  return {
    ...rest,
    ...(lineId ? { lineId } : {}),
    id: `${inv.id}:${b.ruleId}${key ? `:${key}` : ""}`,
    invoiceId: inv.id,
    amountAtRisk: amountAtRisk ?? "0.00",
  };
}

/** Effective tax rate (fraction) to apply when estimating the tax-inclusive impact of an over-charge. */
export function taxFactor(inv: Invoice, lineRate?: string): number {
  const r = lineRate ?? inv.taxRate;
  return r ? D(r).div(100).toNumber() : 0;
}

/** Like `taxFactor`, but nothing is added when the line prices already include tax. */
export const lineTaxFactor = (inv: Invoice, lineRate?: string): number => (isTaxInclusive(inv, D("0.01")) ? 0 : taxFactor(inv, lineRate));

/** Weighted tax estimate for an amount spread across lines with different rates. */
export function weightedTaxFactor(lines: InvoiceLineItem[], fallbackRate?: string): number {
  const amounts = lines.map((line) => D(line.quantity).times(D(line.unitPrice)));
  const gross = sum(amounts);
  if (gross.isZero()) return 0;
  const tax = sum(lines.map((line, i) => amounts[i].times(D(line.taxRate ?? fallbackRate ?? "0")).div(100)));
  return tax.div(gross).toNumber();
}

export const withTax = (amount: ReturnType<typeof D>, factor: number): string =>
  str2(amount.times(1 + factor));

/**
 * Rounding allowance for comparing a stated amount with an exact one. Never smaller than the configured tolerance, and never smaller
 * than half of the currency's own smallest unit per rounded figure: a yen bill cannot show 0.22, so ¥50 against an exact 50.22 is rounding.
 */
export function roundingAllowance(configured: string, currency: string, roundedFigures = 1, slackMinor = 0): ReturnType<typeof D> {
  const dp = currencyDigits(currency); // cached; building a formatter for every comparison was a visible share of an audit
  const half = D(10).pow(-dp).div(2).times(roundedFigures);
  const base = D(configured).times(roundedFigures);
  const floor = half.gt(base) ? half : base;
  return slackMinor > 0 ? floor.plus(D(10).pow(-dp).times(slackMinor).times(roundedFigures)) : floor; // rounding slack from Quant & Audit Controls, in the currency's own minor units
}

/**
 * Whether the line prices already include tax (Dutch "inclusief BTW" receipts, utility bills, B2C shops), so the BTW block at the
 * bottom is a breakdown *inside* the line sum, not an extra charge on top of it.
 * Decided by arithmetic alone: the lines (less discounts) equal the total, and adding the stated tax would overshoot it.
 * When both readings fit (no tax) or neither does, the document is treated as tax-exclusive and checked as before.
 */
export function isTaxInclusive(inv: Invoice, tol: ReturnType<typeof D>): boolean {
  const tax = D(inv.taxAmount);
  if (tax.lte(tol) || inv.lineItems.length === 0) return false;
  const outside = inv.lineItems.some((l) => l.kind === "fee") ? D(0) : D(inv.fees); // a fee stated only in the summary is part of the total too
  const base = sum(inv.lineItems.map((l) => D(l.total))).plus(outside).minus(D(inv.discounts));
  const total = D(inv.total);
  return base.minus(total).abs().lte(tol) && base.plus(tax).minus(total).abs().gt(tol);
}
