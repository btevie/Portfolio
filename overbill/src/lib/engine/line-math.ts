/**
 * Line math in integer minor units, for lines that can be charges, credits (negative) or zero-value.
 * The sign of a line is never inferred or flipped: it is whatever the numbers say, and a line whose stated total is the exact
 * opposite of quantity × price is named as a sign slip instead of being silently absorbed or "fixed".
 */
import type { Invoice, InvoiceLineItem } from "../types";
import { fromMinor, mulMinor, toMinor } from "./minor";

const ZERO = BigInt(0);
export type LineSign = "charge" | "credit" | "zero";
export interface LineProof {
  id: string;
  /** quantity × unit price, rounded once to the currency's minor unit. */
  expected: string;
  stated: string;
  /** stated − expected. Positive: the line is higher than its own inputs support. */
  delta: string;
  sign: LineSign;
  /** The stated total is exactly the opposite of quantity × price (and not zero): the sign was flipped somewhere. */
  flipped: boolean;
  /** quantity × price is zero but the line carries a charge or a credit. */
  zeroBilled: boolean;
}

export function proveLine(l: Pick<InvoiceLineItem, "id" | "quantity" | "unitPrice" | "total">, currency: string): LineProof {
  const expected = mulMinor(l.quantity, l.unitPrice, currency), stated = toMinor(l.total, currency);
  return {
    id: l.id, expected: fromMinor(expected, currency), stated: fromMinor(stated, currency), delta: fromMinor(stated - expected, currency),
    sign: stated > ZERO ? "charge" : stated < ZERO ? "credit" : "zero",
    flipped: expected !== ZERO && stated === -expected,
    zeroBilled: expected === ZERO && stated !== ZERO,
  };
}

export interface LineTotals {
  currency: string;
  /** Sum of positive line totals. */
  charges: string;
  /** Sum of negative line totals (a negative number). */
  credits: string;
  /** charges + credits: the same whatever order the lines come in. */
  net: string;
  zeroLines: number;
  creditLines: number;
  flipped: string[];
  zeroBilled: string[];
}

export function lineTotals(inv: Pick<Invoice, "currency" | "lineItems">): LineTotals {
  let charges = ZERO, credits = ZERO, zeroLines = 0, creditLines = 0;
  const flipped: string[] = [], zeroBilled: string[] = [];
  for (const l of inv.lineItems) {
    const p = proveLine(l, inv.currency), t = toMinor(l.total, inv.currency);
    if (t > ZERO) charges += t; else if (t < ZERO) { credits += t; creditLines++; } else zeroLines++;
    if (p.flipped) flipped.push(l.id);
    if (p.zeroBilled) zeroBilled.push(l.id);
  }
  const f = (n: bigint) => fromMinor(n, inv.currency);
  return { currency: inv.currency, charges: f(charges), credits: f(credits), net: f(charges + credits), zeroLines, creditLines, flipped, zeroBilled };
}
