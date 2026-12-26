/** Money as integer minor units (BigInt). Strings in, strings out: no floating point anywhere. */
const PLAIN = /^(-?)(\d+)(?:\.(\d+))?$/;
const DIGITS = new Map<string, number>();

export function currencyDigits(currency: string): number {
  let d = DIGITS.get(currency);
  if (d === undefined) {
    try { d = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2; } catch { d = 2; }
    DIGITS.set(currency, d);
  }
  return d;
}

/** "1.50" -> [150n, 2]. An unreadable value is zero, as in `D`. */
export function exact(v: string): [bigint, number] {
  const m = PLAIN.exec(v.trim());
  if (!m) return [BigInt(0), 0];
  const frac = m[3] ?? "";
  return [BigInt(`${m[1]}${m[2]}${frac}`), frac.length];
}

/** Move a value from `from` decimals to `to`, rounding half away from zero. */
export function rescale(n: bigint, from: number, to: number): bigint {
  if (from <= to) return n * BigInt(10) ** BigInt(to - from);
  const div = BigInt(10) ** BigInt(from - to), abs = n < 0 ? -n : n;
  const r = (abs + div / BigInt(2)) / div;
  return n < 0 ? -r : r;
}

export const toMinor = (v: string, currency: string): bigint => rescale(...exact(v), currencyDigits(currency));

export function fromMinor(n: bigint, currency: string): string {
  const d = currencyDigits(currency), s = (n < 0 ? -n : n).toString().padStart(d + 1, "0");
  return `${n < 0 ? "-" : ""}${d ? `${s.slice(0, -d)}.${s.slice(-d)}` : s}`;
}

/** a × b, exact, then rounded once to the currency's minor unit. */
export function mulMinor(a: string, b: string, currency: string): bigint {
  const [x, i] = exact(a), [y, j] = exact(b);
  return rescale(x * y, i + j, currencyDigits(currency));
}
