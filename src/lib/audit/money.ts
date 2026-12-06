import Decimal from "decimal.js";
import type { Currency } from "../types";

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };

/** Parse a decimal string; invalid input becomes 0 (extraction validates before this point). */
// Decimals are immutable and the same amount strings are parsed again for every later invoice, so parsed strings are remembered.
const PARSED = new Map<string, Decimal>();
const CANONICAL = /^-?(?:\d{1,40}(?:\.\d{0,40})?|\.\d{1,40})$/;

/** Canonical, non-negative, finite amount string for a parser boundary ("12", "12.5", "0.05"), or null. Never scientific, hex, NaN, Infinity or signed. */
export function canonicalAmount(v: string): string | null {
  const t = v.trim();
  return /^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(t) ? t : null;
}

export function D(v: Decimal.Value | null | undefined): Decimal {
  if (v === null || v === undefined || v === "") return new Decimal(0);
  if (typeof v === "string") {
    const hit = PARSED.get(v);
    if (hit) return hit;
    let d: Decimal;
    // Canonical plain decimals only. Decimal.js would also accept "1e309", "0x10", "NaN" and "Infinity", which must never be smuggled in as money.
    try { d = CANONICAL.test(v) ? new Decimal(v) : new Decimal(0); } catch { d = new Decimal(0); }
    if (v.length <= 40) { if (PARSED.size >= 50_000) PARSED.clear(); PARSED.set(v, d); }
    return d;
  }
  try {
    return new Decimal(v);
  } catch {
    return new Decimal(0);
  }
}

/** Max digits accepted anywhere a user or a document can supply an amount. */
export const MAX_INT_DIGITS = 12;
export const MAX_DECIMAL_DIGITS = 6;

export function isValidDecimal(v: string): boolean {
  return new RegExp(`^-?\\d{1,${MAX_INT_DIGITS}}(\\.\\d{1,${MAX_DECIMAL_DIGITS}})?$`).test(v.trim());
}

export const round2 = (d: Decimal): Decimal => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
export const str2 = (d: Decimal): string => round2(d).toFixed(2);
export const sum = (vals: Decimal[]): Decimal => vals.reduce((a, b) => a.plus(b), new Decimal(0));

const formatters = new Map<string, Intl.NumberFormat>();

/** Rounds to the currency's own number of decimals (0 for JPY, 3 for BHD and KWD), not always 2, so no digit is lost or invented. */
const fractionDigits = new Map<string, number>();
export function formatMoney(amount: Decimal.Value, currency: Currency, opts?: { signed?: boolean }): string {
  let fmt = formatters.get(currency);
  if (!fmt) { fmt = new Intl.NumberFormat("en-IE", { style: "currency", currency }); formatters.set(currency, fmt); }
  let dp = fractionDigits.get(currency);
  if (dp === undefined) fractionDigits.set(currency, (dp = fmt.resolvedOptions().maximumFractionDigits ?? 2));
  const n = D(amount).toDecimalPlaces(dp).toNumber();
  const s = fmt.format(Math.abs(n));
  if (n < 0) return `-${s}`;
  return opts?.signed && n > 0 ? `+${s}` : s;
}

export function pct(part: Decimal, whole: Decimal): Decimal {
  if (whole.isZero()) return new Decimal(0);
  return part.div(whole).times(100);
}
