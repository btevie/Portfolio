import { currencyDigits, exact, fromMinor, mulMinor } from "../engine/minor";

/** Unit prices can carry more decimals than the currency (0.0042 per kWh), so they are kept at six decimals; only totals are rounded to the minor unit. */
const SCALE = 6;
const pow10 = (n: number): bigint => BigInt(10) ** BigInt(n);

export function micro(v: string): bigint {
  const [n, d] = exact(v);
  if (d <= SCALE) return n * pow10(SCALE - d);
  const div = pow10(d - SCALE), abs = n < BigInt(0) ? -n : n, r = (abs + div / BigInt(2)) / div;
  return n < BigInt(0) ? -r : r;
}
export function fromMicro(n: bigint): string {
  const s = (n < BigInt(0) ? -n : n).toString().padStart(SCALE + 1, "0");
  return `${n < BigInt(0) ? "-" : ""}${s.slice(0, -SCALE)}.${s.slice(-SCALE)}`;
}
/** `pct` ("5", "7.25") of an amount, in the amount's own scale, rounded half up. Whole hundredths of a percent only. */
export function pctOf(amount: bigint, pct: string): bigint {
  const hundredths = micro(pct) / BigInt(10_000); // 6dp -> hundredths of a percent
  return (amount * hundredths + BigInt(5_000)) / BigInt(10_000);
}
/** Quantity × a micro-priced unit amount, rounded once to the currency's minor unit. */
export const lineMinor = (unitMicro: bigint, qty: string, currency: string): bigint => mulMinor(fromMicro(unitMicro), qty, currency);
export const minorStr = (n: bigint): string => n.toString();
export const show = (n: bigint, currency: string): string => `${fromMinor(n, currency)} ${currency}`;
export const oneUnit = (currency: string): bigint => pow10(currencyDigits(currency));
export { fromMinor, currencyDigits };
