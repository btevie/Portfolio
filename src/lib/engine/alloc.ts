/**
 * Exact allocation and accumulation in integers. No floats: amounts stay as (bigint, scale) pairs until the one place they are rounded.
 *  - `parseExact` is strict (null for anything that is not a plain decimal) where `exact` in ./minor reads junk as zero.
 *  - `ScaledSum` adds products such as quantity × unit rate at full sub-cent precision and rounds ONCE at the end.
 *  - `hamilton` splits a header discount, credit or fee over lines by largest remainder, so the shares add up to the whole, to the minor unit.
 */
import { currencyDigits, rescale } from "./minor";

const ZERO = BigInt(0), ONE = BigInt(1), TEN = BigInt(10);
const STRICT = /^(-?)(\d+)(?:\.(\d+))?$/;
const pow10 = (n: number): bigint => TEN ** BigInt(n);

/** "1.250" -> { n: 1250n, scale: 3 }. Null for "", "1e3", "1,5", "NaN", " - 2" and every other non-plain-decimal. */
export function parseExact(v: string): { n: bigint; scale: number } | null {
  const m = STRICT.exec(v.trim());
  if (!m) return null;
  const frac = m[3] ?? "";
  return { n: BigInt(`${m[1]}${m[2]}${frac}`), scale: frac.length };
}

/** A running exact total. Values keep every decimal they were given; `toMinor` rounds half away from zero, once. */
export class ScaledSum {
  private n = ZERO;
  private scale = 0;
  private lift(scale: number) {
    if (scale > this.scale) { this.n *= pow10(scale - this.scale); this.scale = scale; }
  }
  private put(n: bigint, scale: number): this {
    this.lift(scale);
    this.n += n * pow10(this.scale - scale);
    return this;
  }
  /** Adds a value. Returns false (and adds nothing) when it is not a plain decimal. */
  add(v: string): boolean {
    const p = parseExact(v);
    if (!p) return false;
    this.put(p.n, p.scale);
    return true;
  }
  /** Adds a × b exactly (a fractional unit rate times a quantity keeps all its decimals). False when either is not a plain decimal. */
  addProduct(a: string, b: string): boolean {
    const x = parseExact(a), y = parseExact(b);
    if (!x || !y) return false;
    this.put(x.n * y.n, x.scale + y.scale);
    return true;
  }
  toMinor(currency: string): bigint { return rescale(this.n, this.scale, currencyDigits(currency)); }
  /** True when the exact total has a part below the currency's minor unit. */
  hasSubUnit(currency: string): boolean { const d = currencyDigits(currency); return this.scale > d && this.n % pow10(this.scale - d) !== ZERO; }
}

/** Σ(a × b), rounded once. Null when any factor is not a plain decimal. */
export function sumProducts(pairs: readonly (readonly [string, string])[], currency: string): bigint | null {
  const s = new ScaledSum();
  for (const [a, b] of pairs) if (!s.addProduct(a, b)) return null;
  return s.toMinor(currency);
}

/**
 * Hamilton (largest-remainder) allocation of `total` minor units over `weights`.
 * Shares are proportional to |weight|, carry the sign of `total`, and add up to `total` exactly.
 * Leftover units go to the largest remainders; ties go to the larger weight, then the earlier position, so the result is the same every time.
 * Null when there is something to split but nothing to split it over (all weights zero, or no weights).
 */
export function hamilton(total: bigint, weights: readonly bigint[]): bigint[] | null {
  const w = weights.map((x) => (x < ZERO ? -x : x)), sum = w.reduce((a, b) => a + b, ZERO);
  if (total === ZERO) return w.map(() => ZERO);
  if (sum === ZERO) return null;
  const mag = total < ZERO ? -total : total;
  const parts = w.map((x, i) => ({ i, base: (mag * x) / sum, rem: (mag * x) % sum, w: x }));
  let left = mag - parts.reduce((a, p) => a + p.base, ZERO);
  for (const p of [...parts].sort((a, b) => (a.rem === b.rem ? (a.w === b.w ? a.i - b.i : a.w > b.w ? -1 : 1) : a.rem > b.rem ? -1 : 1))) {
    if (left <= ZERO) break;
    if (p.rem === ZERO) break; // a zero remainder never earns an extra unit; with a positive sum this cannot leave `left` above zero
    p.base += ONE; left -= ONE;
  }
  return parts.map((p) => (total < ZERO ? -p.base : p.base));
}
