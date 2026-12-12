/**
 * One payment, several invoices. A processor or customer pays a batch and the bank shows a single figure; this checks it against the
 * invoices it should settle, in integer minor units.
 *   expected = Σ amounts − deductions (fees, withholding) the payer says it took
 *   gap      = payout − expected
 * The gap is shared over the invoices by Hamilton allocation (largest remainder), so the shares add up to the gap exactly. When the
 * gap is not zero, the invoices that would explain the payout on their own are looked for, so "short by one bill" is named as that.
 */
import { solveLineSubsetSum } from "../audit/reconcile-math";
import type { InvoiceLineItem } from "../types";
import { hamilton } from "./alloc";
import { currencyDigits, fromMinor, toMinor } from "./minor";

const ZERO = BigInt(0);
const abs = (n: bigint) => (n < ZERO ? -n : n);

export interface PayoutInvoice { id: string; /** Open amount, negative for a credit note. */ amount: string }
export interface Deduction { label: string; amount: string }
export type PayoutCause = "exact" | "rounding" | "short" | "over" | "unallocatable";
export interface PayoutAllocation { id: string; amount: string; share: string; settled: string }
export interface PayoutResult {
  currency: string; expected: string; payout: string; gap: string; cause: PayoutCause;
  /** invoice amount + its share of the gap. Adds up to payout + deductions. */
  allocations: PayoutAllocation[];
  /** Invoices whose amounts alone add up to payout + deductions, when the full set does not. */
  explainedBy?: string[];
}

export function reconcilePayout(input: { currency: string; payout: string; invoices: readonly PayoutInvoice[]; deductions?: readonly Deduction[] }): PayoutResult {
  const cur = input.currency, m = (v: string) => toMinor(v, cur), f = (n: bigint) => fromMinor(n, cur);
  const amounts = input.invoices.map((i) => m(i.amount)), deducted = (input.deductions ?? []).reduce((a, d) => a + m(d.amount), ZERO);
  const due = amounts.reduce((a, b) => a + b, ZERO), payout = m(input.payout), settleTotal = payout + deducted, gap = settleTotal - due;
  // Charges carry the gap; a credit note is never asked to absorb part of a shortfall.
  const weights = amounts.map((a) => (a > ZERO ? a : ZERO));
  const shares = hamilton(gap, weights);
  const cause: PayoutCause = gap === ZERO ? "exact" : !shares ? "unallocatable" : abs(gap) <= BigInt(input.invoices.length) ? "rounding" : gap < ZERO ? "short" : "over";
  const out: PayoutResult = {
    currency: cur, expected: f(due - deducted), payout: f(payout), gap: f(gap), cause,
    allocations: input.invoices.map((i, k) => ({ id: i.id, amount: f(amounts[k]), share: f(shares?.[k] ?? ZERO), settled: f(amounts[k] + (shares?.[k] ?? ZERO)) })),
  };
  if (gap !== ZERO && currencyDigits(cur) === 2 && settleTotal > ZERO) {
    const lines = input.invoices.map((i) => ({ id: i.id, description: i.id, quantity: "1", unitPrice: i.amount, total: i.amount, kind: "item" as const })).filter((_, k) => amounts[k] > ZERO) as InvoiceLineItem[];
    const hit = solveLineSubsetSum(lines, Number(settleTotal), 0);
    if (hit && hit.residualCents === 0 && hit.items.length < lines.length) out.explainedBy = hit.items.map((l) => l.id);
  }
  return out;
}
