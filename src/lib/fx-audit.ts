import { D, Decimal, isValidDecimal } from "./audit/money";
import { parseISO } from "./audit/normalize";
import { converted } from "./bill-ops";
import { isCurrency } from "./currencies";
import type { Currency, FxCharge, Invoice } from "./types";

/** Above this spread over mid-market a conversion is flagged; from `DCC_PCT` it looks like dynamic currency conversion. */
export const MARKUP_PCT = 0.5;
export const DCC_PCT = 3;

export const minorUnits = (c: Currency): number => { try { return new Intl.NumberFormat("en", { style: "currency", currency: c }).resolvedOptions().maximumFractionDigits ?? 2; } catch { return 2; } };
const money = (d: Decimal, c: Currency) => d.toDecimalPlaces(minorUnits(c), Decimal.ROUND_HALF_UP).toFixed(minorUnits(c));
const positive = (v: string | undefined) => !!v && isValidDecimal(v) && D(v).gt(0);

export function validateFxCharge(i: Invoice, f: FxCharge): string | null {
  if (!isCurrency(f.home) || f.home === i.currency) return "Choose a home currency other than the bill's own.";
  if (!positive(f.midRate)) return "Enter the mid-market rate, above zero.";
  if (!positive(f.appliedRate) && !positive(f.charged)) return "Enter the rate they applied, or the amount you were charged.";
  if ((f.appliedRate && !positive(f.appliedRate)) || (f.charged && !positive(f.charged))) return "Rates and amounts must be above zero.";
  return parseISO(f.date) === null ? "Enter the rate date." : null;
}

export interface FxResult { home: Currency; fair: string; charged: string; markup: string; pct: string; level: "ok" | "markup" | "dcc" }

/** The charged amount, when typed, is the fact; otherwise it is worked out from the applied rate. */
export function fxSpread(total: string, f: FxCharge): FxResult {
  const fair = money(D(total).times(f.midRate), f.home);
  const charged = money(f.charged ? D(f.charged) : D(total).times(f.appliedRate!), f.home);
  const markup = D(charged).minus(fair);
  const pct = D(fair).gt(0) ? markup.div(fair).times(100) : D(0);
  const level = markup.lte(0) || pct.lte(MARKUP_PCT) ? "ok" : f.dcc || pct.gte(DCC_PCT) ? "dcc" : "markup";
  return { home: f.home, fair, charged, markup: money(markup, f.home), pct: pct.toFixed(2), level };
}

export interface Ledger { native: { currency: Currency; total: string; count: number }[]; home: string; converted: number; missing: Invoice[]; markup: string; flagged: Invoice[] }

/** Totals per native currency, plus one home figure built only from rates the person supplied. Bills without a rate are listed, never guessed. */
export function fxLedger(invoices: Invoice[], home: Currency): Ledger {
  const native = new Map<Currency, { total: Decimal; count: number }>();
  let sum = D(0), markup = D(0), count = 0;
  const missing: Invoice[] = [], flagged: Invoice[] = [];
  for (const i of invoices) {
    if (i.isCredit) continue;
    const n = native.get(i.currency) ?? { total: D(0), count: 0 };
    native.set(i.currency, { total: n.total.plus(i.total), count: n.count + 1 });
    if (i.currency === home) { sum = sum.plus(i.total); count++; continue; }
    if (i.fxCharge?.home === home) {
      const r = fxSpread(i.total, i.fxCharge);
      sum = sum.plus(r.charged); count++;
      if (r.level !== "ok") { markup = markup.plus(r.markup); flagged.push(i); }
    } else if (i.fx?.to === home) { sum = sum.plus(converted(i.total, i.fx)); count++; }
    else missing.push(i);
  }
  return { native: [...native].map(([currency, v]) => ({ currency, total: money(v.total, currency), count: v.count })), home: money(sum, home), converted: count, missing, markup: money(markup, home), flagged };
}
