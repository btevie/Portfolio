import { fromMinor, toMinor } from "../engine/minor";

/** "12.34" -> 1234 for the currency. */
export const minorOf = (v: string, currency: string): number => Number(toMinor(v, currency));
/** 1234 -> "12.34" with the currency's own digits. */
export const fmt = (n: number, currency: string): string => `${fromMinor(BigInt(n), currency)} ${currency}`;
/** round(a × b ÷ c) on integers, half away from zero, without floating point. */
export function mulDiv(a: number, b: number, c: number): number {
  if (c === 0) return 0;
  const Z = BigInt(0), T = BigInt(2);
  const n = BigInt(a) * BigInt(b), d = BigInt(c), neg = (n < Z) !== (d < Z);
  const an = n < Z ? -n : n, ad = d < Z ? -d : d;
  const r = (an * T + ad) / (ad * T);
  return Number(neg ? -r : r);
}
