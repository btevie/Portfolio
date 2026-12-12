/**
 * Unit basis and currency basis, so a rate jump is only reported when two prices are measured the same way.
 * "€4.00 per kg" next to "€2.00 per 500 g" is the same price; "€12 per dozen" next to "€1 each" is the same price; "$10 per day" next to
 * "$10 per month" is not comparable at all. All sizes are exact rationals (bigint) in a base unit per dimension, so the same text always
 * gives the same answer and no float is involved.
 */
import type { FxPin } from "../types";
import { parseExact } from "./alloc";

type Q = { n: bigint; d: bigint };
export type Dim = "mass" | "volume" | "length" | "energy" | "data" | "duration" | "period" | "count";
export interface Basis { dim: Dim; /** Size of one priced unit, in the dimension's base unit. */ size: Q; label: string }

const B = (n: number | string, d: number | string = 1): Q => ({ n: BigInt(n), d: BigInt(d) });
const mul = (a: Q, b: Q): Q => ({ n: a.n * b.n, d: a.d * b.d });
const eq = (a: Q, b: Q) => a.n * b.d === b.n * a.d;
const ZERO = BigInt(0);

// Base units: mg, ml, mm, Wh, MB, minute, month, piece.
const UNITS: Record<string, [Dim, Q]> = {
  mg: ["mass", B(1)], g: ["mass", B(1000)], kg: ["mass", B(1_000_000)], lb: ["mass", B(45359237, 100)], lbs: ["mass", B(45359237, 100)], oz: ["mass", B(28349523125, 1_000_000)],
  ml: ["volume", B(1)], cl: ["volume", B(10)], dl: ["volume", B(100)], l: ["volume", B(1000)], ltr: ["volume", B(1000)], litre: ["volume", B(1000)], liter: ["volume", B(1000)], litres: ["volume", B(1000)], liters: ["volume", B(1000)], gal: ["volume", B(3785411784, 1_000_000)],
  mm: ["length", B(1)], cm: ["length", B(10)], m: ["length", B(1000)], km: ["length", B(1_000_000)], ft: ["length", B(3048, 10)], in: ["length", B(254, 10)],
  wh: ["energy", B(1)], kwh: ["energy", B(1000)], mwh: ["energy", B(1_000_000)], gwh: ["energy", B(1_000_000_000)],
  mb: ["data", B(1)], gb: ["data", B(1000)], tb: ["data", B(1_000_000)],
  hour: ["duration", B(60)], hr: ["duration", B(60)], day: ["duration", B(1440)], week: ["duration", B(10080)],
  month: ["period", B(1)], quarter: ["period", B(3)], year: ["period", B(12)], annual: ["period", B(12)],
  each: ["count", B(1)], unit: ["count", B(1)], piece: ["count", B(1)], pc: ["count", B(1)], seat: ["count", B(1)], user: ["count", B(1)], licence: ["count", B(1)], license: ["count", B(1)],
  dozen: ["count", B(12)], gross: ["count", B(144)], hundred: ["count", B(100)], thousand: ["count", B(1000)],
};
const SIZED = /(?:(\d{1,4})\s*[x×]\s*)?(\d+(?:[.,]\d{1,6})?)\s*(mg|kg|g|lbs?|oz|ml|cl|dl|litres?|liters?|ltr|l|gal|mm|cm|km|m|ft|kwh|mwh|gwh|wh|mb|gb|tb)(?![a-z0-9])/i;
const PER = /(?:\bper\b|\/|\bp\.)\s*(kg|g|lb|oz|l|ml|kwh|mwh|gb|tb|hour|hr|day|week|month|quarter|year|annum|dozen|gross|each|unit|piece|pc|seat|user|licen[cs]e)s?(?![a-z])/i;
const NAMED = /\b(monthly|annual|yearly|quarterly|hourly|daily|weekly|dozen|gross)\b/i;
const NAMED_MAP: Record<string, string> = { monthly: "month", annual: "annual", yearly: "year", quarterly: "quarter", hourly: "hour", daily: "day", weekly: "week", dozen: "dozen", gross: "gross" };
const PACK = [/\b(?:pack|case|box|carton|crate|bundle)\s+of\s+(\d{1,5})\b/i, /\b(\d{1,5})\s*[- ]?(?:pack|pk|pcs|pieces|ct|count|stuks)\b/i, /\b(\d{1,5})\s*[x×]\s*(?![\d.,]+\s*(?:mg|kg|g|ml|cl|l|m|cm)\b)/i];
const PER_COUNT = /\bper\s+(100|1000|1,000|hundred|thousand)\b/i;

/** The basis a line description states, or null when it states none (most lines: the price is simply per item). */
const BASIS_CACHE = new Map<string, Basis | null>();
export function unitBasis(text: string): Basis | null {
  const hit = BASIS_CACHE.get(text);
  if (hit !== undefined) return hit;
  const out = readBasis(text);
  if (BASIS_CACHE.size >= 20_000) BASIS_CACHE.clear();
  BASIS_CACHE.set(text, out);
  return out;
}
function readBasis(text: string): Basis | null {
  const t = text.normalize("NFKC");
  const s = SIZED.exec(t);
  if (s) {
    const [dim, base] = UNITS[s[3].toLowerCase()];
    const amt = parseExact(s[2].replace(",", "."));
    if (amt) return { dim, size: mul(mul({ n: amt.n, d: BigInt(10) ** BigInt(amt.scale) }, base), s[1] ? B(s[1]) : B(1)), label: s[0].trim() };
  }
  const pc = PER_COUNT.exec(t);
  if (pc) { const w = pc[1].replace(",", "").toLowerCase(); return { dim: "count", size: B(w === "100" || w === "hundred" ? 100 : 1000), label: pc[0] }; }
  for (const re of PACK) { const m = re.exec(t); if (m && Number(m[1]) > 0) return { dim: "count", size: B(m[1]), label: m[0].trim() }; }
  const p = PER.exec(t) ?? NAMED.exec(t);
  if (p) {
    const k = (NAMED_MAP[p[1].toLowerCase()] ?? p[1].toLowerCase()).replace(/^annum$/, "year");
    const u = UNITS[k] ?? UNITS[k.replace(/s$/, "")];
    if (u) return { dim: u[0], size: u[1], label: p[0].trim() };
  }
  return null;
}

export type BasisChange = { kind: "same" } | { kind: "unknown" } | { kind: "changed"; from: string; to: string } | { kind: "scaled"; /** current size ÷ earlier size */ ratio: Q; from: string; to: string };

/** Unknown (one side states nothing) is not a change: nothing says the basis moved, so nothing blocks the alert either. */
export function compareBasis(prev: string, cur: string): BasisChange {
  const a = unitBasis(prev), b = unitBasis(cur);
  if (!a || !b) return { kind: "unknown" };
  if (a.dim !== b.dim) return { kind: "changed", from: a.label, to: b.label };
  if (eq(a.size, b.size)) return { kind: "same" };
  return { kind: "scaled", ratio: { n: b.size.n * a.size.d, d: b.size.d * a.size.n }, from: a.label, to: b.label };
}

const roundDiv = (a: bigint, b: bigint): bigint => { const neg = a < ZERO; const q = ((neg ? -a : a) * BigInt(2) + b) / (b * BigInt(2)); return neg ? -q : q; };

/** Price change per base unit, in basis points (100 = 1%), after taking both pack sizes out. Null when a figure is not a positive plain decimal. */
export function normalizedChangeBps(prevUnit: string, prev: Basis | null, curUnit: string, cur: Basis | null): bigint | null {
  const p = parseExact(prevUnit), c = parseExact(curUnit);
  if (!p || !c || p.n <= ZERO || c.n <= ZERO) return null;
  const ps = prev?.size ?? B(1), cs = cur?.size ?? B(1);
  const pow = (n: number) => BigInt(10) ** BigInt(n);
  // (cur ÷ curSize) ÷ (prev ÷ prevSize)
  const num = c.n * cs.d * pow(p.scale) * ps.n, den = pow(c.scale) * cs.n * p.n * ps.d;
  return roundDiv(num * BigInt(10000), den) - BigInt(10000);
}

export type RateGuard = { allow: true } | { allow: false; reason: "currency" | "unit" | "fx"; note: string };
export interface RateSide { description: string; currency: string; fx?: Pick<FxPin, "to" | "rate"> }

/** Whether an earlier price and a current one may be compared at all. A jump across a changed currency, FX pin or pricing unit is a different price, not a rise. */
export function guardRateJump(prev: RateSide, cur: RateSide): RateGuard {
  if (prev.currency !== cur.currency) return { allow: false, reason: "currency", note: `Priced in ${prev.currency} before and ${cur.currency} now: not the same basis.` };
  if (prev.fx || cur.fx) {
    if (!prev.fx || !cur.fx || prev.fx.to !== cur.fx.to || prev.fx.rate !== cur.fx.rate) return { allow: false, reason: "fx", note: "The converted figures use different exchange rates, so a difference between them is currency movement, not a price change." };
  }
  const b = compareBasis(prev.description, cur.description);
  if (b.kind === "changed") return { allow: false, reason: "unit", note: `Priced per "${b.from}" before and "${b.to}" now: not the same unit.` };
  if (b.kind === "scaled") return { allow: false, reason: "unit", note: `Priced per "${b.from}" before and "${b.to}" now: compare the price per base unit instead.` };
  return { allow: true };
}
