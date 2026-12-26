/**
 * Currency movement versus overcharge. A bill in a foreign currency is captured at one rate (the pin) and settled at another.
 * The home-currency gap between "what it should have cost at the capture rate" and "what actually left your account" splits exactly into:
 *   priceEffect = (billed − expected) × capture rate        the vendor billed more or less than it should have
 *   fxEffect    = billed × (settle rate − capture rate)     the exchange rate moved between capture and settlement
 * The two are each rounded once from exact products, and add up to the whole gap. The capture figures are never touched.
 */
import { isValidDecimal, D } from "../audit/money";
import { parseISO } from "../audit/normalize";
import type { Invoice } from "../types";
import { fromMinor, mulMinor } from "./minor";

export interface FxSettlement {
  /** Currency the bill is in, and the currency it was valued and settled in. */
  from: string; to: string;
  captureRate: string; settleRate: string;
  billed: string; expected: string;
  expectedAtCapture: string; billedAtCapture: string; billedAtSettlement: string;
  priceEffect: string; fxEffect: string; totalGap: string;
  /** The settlement rate is dated before the capture rate, which is not possible for one payment. */
  datesOutOfOrder: boolean;
}

/** `expected`: what the bill should have come to, in the bill's currency. Defaults to the billed amount (no overcharge). `billed` defaults to the bill total. */
export function fxSettlement(inv: Pick<Invoice, "currency" | "total" | "fx">, opts: { expected?: string; billed?: string } = {}): FxSettlement | null {
  const pin = inv.fx;
  if (!pin?.settledRate || !pin.settledDate) return null;
  const to = pin.to, billed = opts.billed ?? inv.total, expected = opts.expected ?? billed;
  const atCapture = (v: string) => mulMinor(v, pin.rate, to), atSettle = (v: string) => mulMinor(v, pin.settledRate!, to);
  const f = (n: bigint) => fromMinor(n, to);
  const expectedCap = atCapture(expected), billedCap = atCapture(billed), billedSet = atSettle(billed);
  const priceEffect = billedCap - expectedCap, fxEffect = billedSet - billedCap;
  return {
    from: inv.currency, to, captureRate: pin.rate, settleRate: pin.settledRate, billed, expected,
    expectedAtCapture: f(expectedCap), billedAtCapture: f(billedCap), billedAtSettlement: f(billedSet),
    priceEffect: f(priceEffect), fxEffect: f(fxEffect), totalGap: f(billedSet - expectedCap),
    datesOutOfOrder: parseISO(pin.settledDate) !== null && parseISO(pin.date) !== null && pin.settledDate < pin.date,
  };
}

/** Records the settlement rate beside the capture rate, once. The capture rate, date and currency cannot be changed here, and a recorded settlement is not overwritten. */
export function recordSettlementRate(invoices: Invoice[], id: string, rate: string, date: string): { ok: true; invoices: Invoice[] } | { ok: false; error: string } {
  const inv = invoices.find((i) => i.id === id);
  if (!inv) return { ok: false, error: "That bill was not found." };
  if (!inv.fx) return { ok: false, error: "Pin the rate at capture first, then record the rate it settled at." };
  if (inv.fx.settledRate !== undefined) return { ok: false, error: "A settlement rate is already recorded for this bill." };
  if (!isValidDecimal(rate) || rate.trim().startsWith("-") || D(rate).lte(0)) return { ok: false, error: "Enter the settlement rate above zero." };
  if (parseISO(date) === null) return { ok: false, error: "Enter the day the payment settled." };
  if (date < inv.fx.date) return { ok: false, error: "The settlement day cannot be before the capture day." };
  return { ok: true, invoices: invoices.map((i) => (i.id === id ? { ...i, fx: { ...i.fx!, settledRate: rate.trim(), settledDate: date } } : i)) };
}
