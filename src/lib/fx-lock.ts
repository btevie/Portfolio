import { D, Decimal, round2 } from "./audit/money";
import { daysBetween, parseISO } from "./audit/normalize";
import type { FxPin, Invoice } from "./types";

export interface FxView {
  /** The bill's own currency and amount: a converted figure never replaces them. */
  from?: string;
  amount?: string;
  to: string;
  /** The amount at the rate on the bill's date. Never moves once pinned. */
  atBill: string;
  /** The same amount at the current rate; null until one is entered. */
  now: string | null;
  /** now − atBill; positive means the bill costs more in your currency today. */
  change: string | null;
  /** Rate date is more than a week from the bill date: the reference rate is not "the rate on the invoice date". */
  refStale: boolean;
}

/** One amount in both valuations, each rounded once from the exact product. */
export function fxView(amount: string, pin: FxPin, billDate?: string, from?: string): FxView {
  const atBill = round2(D(amount).times(D(pin.rate)));
  const now = pin.nowRate ? round2(D(amount).times(D(pin.nowRate))) : null;
  const a = parseISO(pin.date), b = billDate ? parseISO(billDate) : null;
  return { ...(from ? { from, amount } : {}), to: pin.to, atBill: atBill.toFixed(2), now: now ? now.toFixed(2) : null, change: now ? now.minus(atBill).toFixed(2) : null, refStale: a !== null && b !== null && Math.abs(daysBetween(a, b)) > 7 };
}

export interface FxTotals { currency: string; atBill: string; now: string | null; change: string | null; bills: number; unconverted: number }

/** Bills in other currencies expressed in the reporting currency, both ways. Only bills pinned to that currency count; the rest are counted, never guessed. Credit notes are left out. */
export function reportingTotals(invoices: Invoice[], reporting: string): FxTotals {
  let atBill = new Decimal(0), now = new Decimal(0), bills = 0, unconverted = 0, allNow = true;
  for (const i of invoices) {
    if (i.isCredit || i.currency === reporting) continue;
    if (!i.fx || i.fx.to !== reporting) { unconverted++; continue; }
    const v = fxView(i.total, i.fx, i.date);
    atBill = atBill.plus(v.atBill); bills++;
    if (v.now === null) allNow = false; else now = now.plus(v.now);
  }
  const haveNow = bills > 0 && allNow;
  return { currency: reporting, atBill: atBill.toFixed(2), now: haveNow ? now.toFixed(2) : null, change: haveNow ? now.minus(atBill).toFixed(2) : null, bills, unconverted };
}
