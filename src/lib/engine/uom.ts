/**
 * Rates are only comparable once both sit on the same unit and term basis. This restates one price on another price's basis, exactly:
 * "€4.00 per kg" as "€2.00 per 500 g", "€100 per month" as "€1,200 per year". Sizes come from `unitBasis` (exact rationals), the
 * multiplication is bigint, and the one rounding is half away from zero at the stated number of decimals. Nothing here uses a float.
 *   same         both sides state the same size: the price is returned unchanged
 *   scaled       same dimension, different size: the price is restated
 *   incomparable different dimensions ("per day" against "per month"): no honest conversion exists
 *   unstated     at least one side says nothing about its basis: the price is returned unchanged and nothing is claimed
 */
import { parseExact } from "./alloc";
import { unitBasis } from "./basis";

const ZERO = BigInt(0), TEN = BigInt(10);
const abs = (n: bigint) => (n < ZERO ? -n : n);

export type RestateKind = "same" | "scaled" | "incomparable" | "unstated";
export interface Restated { kind: RestateKind; /** The price on the target basis (decimal string). Equal to the input unless `kind` is "scaled". */ price: string; /** Multiplier applied, "n/d". */ factor?: string; from?: string; to?: string }

const roundDiv = (a: bigint, b: bigint): bigint => { const q = (abs(a) * BigInt(2) + abs(b)) / (abs(b) * BigInt(2)); return (a < ZERO) !== (b < ZERO) && a !== ZERO ? -q : q; };

function format(n: bigint, places: number): string {
  const neg = n < ZERO, s = abs(n).toString().padStart(places + 1, "0");
  const body = places ? `${s.slice(0, -places)}.${s.slice(-places)}` : s;
  return `${neg ? "-" : ""}${body}`;
}

/** `price` is quoted on the basis `fromText` states (a unit label like "per kg", or a description); the result is that price on `toText`'s basis. */
export function restatePrice(price: string, fromText: string, toText: string, places = 4): Restated {
  const a = unitBasis(fromText), b = unitBasis(toText), p = parseExact(price);
  if (!p || !a || !b) return { kind: "unstated", price };
  if (a.dim !== b.dim) return { kind: "incomparable", price, from: a.label, to: b.label };
  if (a.size.n * b.size.d === b.size.n * a.size.d) return { kind: "same", price, from: a.label, to: b.label };
  // price × (target size ÷ source size), rounded once.
  const num = p.n * b.size.n * a.size.d * TEN ** BigInt(places), den = TEN ** BigInt(p.scale) * b.size.d * a.size.n;
  return { kind: "scaled", price: format(roundDiv(num, den), places), factor: `${b.size.n * a.size.d}/${b.size.d * a.size.n}`, from: a.label, to: b.label };
}

export interface RateChange { comparable: boolean; /** Change of the current price over the earlier one, restated on the current basis. Basis points, signed. */ bps: bigint | null; earlierOnCurrentBasis: string | null; note?: string }

/** Earlier price against current price, after putting the earlier one on the current basis. Null bps when it cannot be done honestly. */
export function compareRates(earlier: { price: string; text: string }, current: { price: string; text: string }): RateChange {
  const r = restatePrice(earlier.price, earlier.text, current.text, 6), c = parseExact(current.price), e = parseExact(r.price);
  if (r.kind === "incomparable") return { comparable: false, bps: null, earlierOnCurrentBasis: null, note: `Priced per "${r.from}" before and "${r.to}" now: no exact conversion between them.` };
  if (!c || !e || e.n <= ZERO) return { comparable: false, bps: null, earlierOnCurrentBasis: null };
  // (cur ÷ earlier) − 1, in basis points, from the two scaled integers.
  const num = c.n * TEN ** BigInt(e.scale) * BigInt(10000), den = e.n * TEN ** BigInt(c.scale);
  return { comparable: true, bps: roundDiv(num, den) - BigInt(10000), earlierOnCurrentBasis: r.price, ...(r.kind === "scaled" ? { note: `Earlier price restated from "${r.from}" to "${r.to}".` } : {}) };
}

export const isExactSameBasis = (a: string, b: string): boolean => { const r = restatePrice("1", a, b); return r.kind === "same" || r.kind === "unstated"; };
