/** Shared helpers for levels 9 to 12. Money goes in as whole cents; statistics computed from it may be floats. */
import { neumaierSum } from "../level19/stable";

export function assertCents(values: number[]): void {
  for (const v of values) if (!Number.isSafeInteger(v)) throw new RangeError(`not a whole number of cents: ${v}`);
}

export const sum = (v: number[]) => neumaierSum(v);
export function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b), n = s.length;
  return !n ? 0 : n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
}
/** 1.4826 × median absolute deviation: a standard deviation that one odd bill cannot inflate. */
export const madSigma = (v: number[]) => { const m = median(v); return 1.4826 * median(v.map((x) => Math.abs(x - m))); };
/** Noise from bill-to-bill changes, so a steady trend is not counted as noise. */
export const diffSigma = (v: number[]) => madSigma(v.slice(1).map((x, i) => x - v[i])) / Math.SQRT2;

const E = [1, 10, 100, 1000, 10000, 100000, 1000000];
/** A decimal string as a whole number of 10^-places, rounded half away from zero. Null when it is not a plain decimal. */
export function scaled(text: string, places: number): bigint | null {
  const m = /^\s*(-?)(\d*)(?:\.(\d*))?\s*$/.exec(text);
  if (!m || (!m[2] && !m[3])) return null;
  const frac = (m[3] ?? "").padEnd(places + 1, "0");
  let n = BigInt(m[2] || "0") * BigInt(E[places]) + BigInt(frac.slice(0, places) || "0");
  if (Number(frac[places]) >= 5) n += BigInt(1);
  return m[1] ? -n : n;
}

export type Mode = "half-up" | "half-even" | "floor" | "ceil";
export const MODES: Mode[] = ["half-up", "half-even", "floor", "ceil"];
/** n/d rounded to a whole number, exactly. d must be positive. "half-up" sends halves away from zero, as invoices do. */
export function roundRatio(n: bigint, d: bigint, mode: Mode): bigint {
  const one = BigInt(1), zero = BigInt(0);
  let q = n / d, r = n % d;
  if (r < zero) { q -= one; r += d; } // q is now the floor and 0 <= r < d
  if (r === zero) return q;
  if (mode === "floor") return q;
  if (mode === "ceil") return q + one;
  const twice = r * BigInt(2);
  if (twice !== d) return twice > d ? q + one : q;
  if (mode === "half-up") return n < zero ? q : q + one;
  return q % BigInt(2) === zero ? q : q + one;
}
