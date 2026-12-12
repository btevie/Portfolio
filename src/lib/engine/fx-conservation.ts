/**
 * Three rates, one invoice, and the conservation rules around the money.
 *  - `fxLegs` keeps quoted_fx (the rate the vendor or the deal quoted), invoice_date_fx (the rate on the invoice date) and settled_fx (the rate the payment actually moved at) apart,
 *    and splits the home-currency gap into price / quote-to-invoice drift / invoice-to-settlement drift. Each leg is rounded once from an exact product, so the parts telescope to the whole.
 *    Intermediary, bank and FX-margin fees are separate money on top of the principal: they are compared with what left the account and never folded into the invoice.
 *  - `settlementConservation` enforces total = paid + credited + written off + open, in minor units, and names every way it can break.
 * Pure: nothing here converts one currency into another except by a rate the caller supplies, and nothing is saved.
 */
import { parseExact } from "./alloc";
import { fromMinor, mulMinor, toMinor } from "./minor";

const ZERO = BigInt(0);
const isRate = (r: string | undefined): r is string => { const p = r === undefined ? null : parseExact(r); return !!p && p.n > ZERO; };

export interface FxLegsInput {
  /** The bill's currency and the currency it is valued and paid in. */
  from: string; to: string;
  billed: string; expected?: string;
  quotedRate?: string; invoiceDateRate: string; settledRate: string;
  /** ISO dates, used only to check the order quoted ≤ invoice ≤ settled. */
  quotedDate?: string; invoiceDate?: string; settledDate?: string;
  /** Fees charged on top of the principal, in `to`. */
  fees?: { intermediary?: string; fxMargin?: string; other?: string };
  /** What actually left the account, in `to`, fees included. */
  debited?: string;
}
export interface FxLegs {
  principalQuoted?: string; principalInvoice: string; principalSettled: string; expectedAtBase: string;
  /** Vendor billed more (+) or less (−) than it should have, valued at the base rate (quoted if given, else invoice date). */
  priceEffect: string;
  /** Rate moved between quote and invoice date. Zero when no quote was given. */
  quoteToInvoiceFx: string;
  /** Rate moved between invoice date and settlement. */
  invoiceToSettledFx: string;
  /** settled principal − expected at base. priceEffect + quoteToInvoiceFx + invoiceToSettledFx, exactly. */
  totalGap: string;
  fees: string;
  /** debited − principal at settlement. Present when `debited` is given. */
  impliedFees?: string;
  /** impliedFees − declared fees: money that left the account that nothing explains (positive) or fees declared but not seen (negative). */
  unexplainedFees?: string;
  violations: string[];
}

export function fxLegs(i: FxLegsInput): FxLegs | null {
  const violations: string[] = [];
  if (!isRate(i.invoiceDateRate) || !isRate(i.settledRate) || (i.quotedRate !== undefined && !isRate(i.quotedRate))) return null;
  if (!parseExact(i.billed) || (i.expected !== undefined && !parseExact(i.expected))) return null;
  const to = i.to, expected = i.expected ?? i.billed, base = i.quotedRate ?? i.invoiceDateRate;
  const at = (v: string, r: string) => mulMinor(v, r, to), f = (n: bigint) => fromMinor(n, to);
  const expectedBase = at(expected, base), billedBase = at(i.billed, base), billedInv = at(i.billed, i.invoiceDateRate), billedSet = at(i.billed, i.settledRate);
  const priceEffect = billedBase - expectedBase, q2i = billedInv - billedBase, i2s = billedSet - billedInv;
  if (i.from === i.to && [i.quotedRate, i.invoiceDateRate, i.settledRate].some((r) => r !== undefined && r !== "1" && !/^1(\.0+)?$/.test(r))) violations.push("same_currency_rate_not_one");
  const d = (a?: string, b?: string) => a !== undefined && b !== undefined && a > b;
  if (d(i.quotedDate, i.invoiceDate)) violations.push("quote_after_invoice");
  if (d(i.invoiceDate, i.settledDate)) violations.push("invoice_after_settlement");
  if (d(i.quotedDate, i.settledDate)) violations.push("quote_after_settlement");

  const parts = [i.fees?.intermediary, i.fees?.fxMargin, i.fees?.other];
  let fees = ZERO;
  for (const p of parts) {
    if (p === undefined) continue;
    const x = parseExact(p);
    if (!x || x.n < ZERO) { violations.push("fee_not_a_non_negative_amount"); continue; }
    fees += toMinor(p, to);
  }
  let implied: bigint | undefined;
  if (i.debited !== undefined) {
    if (!parseExact(i.debited)) violations.push("debited_unreadable");
    else {
      implied = toMinor(i.debited, to) - billedSet;
      if (implied < ZERO) violations.push("debited_below_principal");
    }
  }
  return {
    ...(i.quotedRate ? { principalQuoted: f(billedBase) } : {}), principalInvoice: f(billedInv), principalSettled: f(billedSet), expectedAtBase: f(expectedBase),
    priceEffect: f(priceEffect), quoteToInvoiceFx: f(q2i), invoiceToSettledFx: f(i2s), totalGap: f(billedSet - expectedBase), fees: f(fees),
    ...(implied !== undefined ? { impliedFees: f(implied), unexplainedFees: f(implied - fees) } : {}), violations,
  };
}

export interface SettlementInput { currency: string; total: string; paid?: string; credited?: string; writtenOff?: string }
export interface SettlementCheck {
  ok: boolean; open: string;
  /** Anything past zero that was paid, credited or written off beyond the total. */
  excess: string;
  violations: ("unreadable" | "negative_component" | "overpaid" | "credit_exceeds_total" | "write_off_exceeds_remainder")[];
}

/** total = paid + credited + writtenOff + open, with open never below zero and every part on the same side as the total (a credit note's parts are negative). */
export function settlementConservation(i: SettlementInput): SettlementCheck {
  const cur = i.currency, v: SettlementCheck["violations"] = [];
  const read = (s: string | undefined) => (s === undefined ? ZERO : parseExact(s) ? toMinor(s, cur) : null);
  const t = read(i.total) ?? null, p = read(i.paid), c = read(i.credited), w = read(i.writtenOff);
  if (t === null || p === null || c === null || w === null) return { ok: false, open: fromMinor(ZERO, cur), excess: fromMinor(ZERO, cur), violations: ["unreadable"] };
  const s = t < ZERO ? -BigInt(1) : BigInt(1), T = t * s, P = p * s, C = c * s, W = w * s;
  if (P < ZERO || C < ZERO || W < ZERO) v.push("negative_component");
  if (C > T) v.push("credit_exceeds_total");
  const afterCredit = T - C > ZERO ? T - C : ZERO;
  if (P + C > T && !v.includes("credit_exceeds_total")) v.push("overpaid");
  if (W > afterCredit - P && afterCredit - P >= ZERO) v.push("write_off_exceeds_remainder");
  const open = T - P - C - W, excess = open < ZERO ? -open : ZERO;
  return { ok: v.length === 0 && open >= ZERO, open: fromMinor((open > ZERO ? open : ZERO) * s, cur), excess: fromMinor(excess * s, cur), violations: v };
}
