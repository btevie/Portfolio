/**
 * Level 12: can the printed quantities, prices and tax rates produce the billed total at all? Every value is an exact fraction.
 * The interval runs from rounding every step down to rounding every step up, so a total outside it cannot come from any
 * mix of rounding rules. That is a statement about the figures as read, not about why they differ.
 */
import { assertCents, MODES, roundRatio, scaled, type Mode } from "./cents";

export interface PricedLine { quantity: string; unitPrice: string; /** Percent, "21". */ taxRate?: string; /** Share of a period, such as 12 of 31 days. */ prorate?: { num: number; den: number } }
export interface RoundingBill { totalCents: number; lines: PricedLine[]; /** Stated amounts added as they are: discounts (negative), stated tax, header fees. */ fixedCents?: number }
export type Verdict = "reproduced" | "within-bounds" | "impossible";
export interface Proof { verdict: Verdict; minCents: number; maxCents: number; totalCents: number; /** Distance outside the interval; 0 inside it. */ gapCents: number; rules: string[] }

const ONE = BigInt(1), ZERO = BigInt(0), LINE_DEN = BigInt(10_000_000_000), RATE_DEN = BigInt(100_000_000);
interface Frac { n: bigint; d: bigint }
const gcd = (a: bigint, b: bigint): bigint => (b === ZERO ? (a < ZERO ? -a : a) : gcd(b, a % b));
const frac = (n: bigint, d: bigint): Frac => { const g = gcd(n, d) || ONE; return { n: n / g, d: d / g }; };
const add = (a: Frac, b: Frac) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
const total = (v: Frac[]) => v.reduce(add, { n: ZERO, d: ONE });
const times = (a: Frac, rate: bigint) => frac(a.n * rate, a.d * RATE_DEN); // rate is percent with 6 decimals
const whole = (n: bigint): Frac => ({ n, d: ONE });
const round = (f: Frac, m: Mode) => roundRatio(f.n, f.d, m);

export function proveTotal(bill: RoundingBill): Proof | null {
  const fixed = bill.fixedCents ?? 0;
  assertCents([bill.totalCents, fixed]);
  if (!bill.lines.length) return null;
  const lines: { x: Frac; rate: bigint }[] = [];
  for (const l of bill.lines) {
    const q = scaled(l.quantity, 6), p = scaled(l.unitPrice, 6), rate = scaled(l.taxRate || "0", 6);
    // More decimals than are carried here would mean proving a result for figures that are not the printed ones.
    if ([l.quantity, l.unitPrice, l.taxRate || "0"].some((v) => /\.\d{6}\d*[1-9]/.test(v))) return null;
    const share = l.prorate ?? { num: 1, den: 1 };
    if (q === null || p === null || rate === null || rate < ZERO || !Number.isSafeInteger(share.num) || !Number.isSafeInteger(share.den) || share.den <= 0) return null;
    lines.push({ x: frac(q * p * BigInt(share.num), LINE_DEN * BigInt(share.den)), rate });
  }
  const rates = [...new Set(lines.map((l) => l.rate))];
  const add0 = BigInt(fixed), target = BigInt(bill.totalCents), rules: string[] = [];
  let min = ZERO, max = ZERO;
  for (const l of lines) {
    const lo = round(l.x, "floor"), hi = round(l.x, "ceil");
    min += lo + round(times(whole(lo), l.rate), "floor");
    max += hi + round(times(whole(hi), l.rate), "ceil");
  }
  min += add0; max += add0;
  for (const m of MODES) {
    const rounded = lines.map((l) => ({ c: round(l.x, m), rate: l.rate }));
    const net = rounded.reduce((s, l) => s + l.c, ZERO);
    const exact = total(lines.map((l) => l.x));
    const group = (rate: bigint, values: Frac[]) => round(times(total(values), rate), m);
    const readings: [string, bigint][] = [
      ["each line and its tax rounded", net + rounded.reduce((s, l) => s + round(times(whole(l.c), l.rate), m), ZERO)],
      ["each line rounded, tax on the total", net + rates.reduce((s, r) => s + group(r, rounded.filter((l) => l.rate === r).map((l) => whole(l.c))), ZERO)],
      ["net and tax each rounded once", round(exact, m) + rates.reduce((s, r) => s + group(r, lines.filter((l) => l.rate === r).map((l) => l.x)), ZERO)],
      ["rounded once at the end", round(add(exact, total(lines.map((l) => times(l.x, l.rate)))), m)],
    ];
    for (const [where, value] of readings) if (value + add0 === target) rules.push(`${m}, ${where}`);
  }
  const gap = target < min ? min - target : target > max ? target - max : ZERO;
  return { verdict: rules.length ? "reproduced" : gap > ZERO ? "impossible" : "within-bounds", minCents: Number(min), maxCents: Number(max), totalCents: bill.totalCents, gapCents: Number(gap), rules };
}

export interface Tier { /** Upper bound of the tier in units; leave out for the last one. */ upTo?: string; unitPrice: string }
/** Graduated tiers as priced lines: each unit is charged at the price of the tier it falls in. */
export function tierLines(quantity: string, tiers: Tier[], taxRate?: string): PricedLine[] {
  const q = scaled(quantity, 6);
  if (q === null) return [];
  const text = (n: bigint) => `${n / BigInt(1_000_000)}.${String(n % BigInt(1_000_000)).padStart(6, "0")}`;
  const out: PricedLine[] = [];
  let floor = ZERO;
  for (const t of tiers) {
    const top = t.upTo === undefined ? q : scaled(t.upTo, 6);
    if (top === null) return [];
    const used = (q < top ? q : top) - floor;
    if (used > ZERO) out.push({ quantity: text(used), unitPrice: t.unitPrice, taxRate });
    floor = top;
    if (q <= top) break;
  }
  return q > floor ? [] : out;
}
