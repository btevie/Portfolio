/**
 * Jurisdiction-aware tax engine. Everything is integer minor units (BigInt); each tax figure is rounded once, half away from zero.
 * Tax-exclusive prices add tax on top; tax-inclusive prices have tax extracted from the gross. A discount comes off before tax
 * (it lowers the taxable base) or after tax (tax stays on the undiscounted amount). Reverse charge puts no tax on the bill; the
 * tax the buyer must self-account for is returned beside it.
 */
import { COUNTRY_RATES } from "../audit/vatAuditor";
import { exact, fromMinor, mulMinor, toMinor } from "../engine/minor";

export type PriceMode = "exclusive" | "inclusive";
export type DiscountOrder = "before_tax" | "after_tax";
export type TaxRounding = "per_rate" | "per_line";

export interface TaxLineIn { id: string; quantity: string; unitPrice: string; /** Percent, e.g. "21". Missing = the invoice default. */ rate?: string }
export interface TaxInput {
  currency: string;
  mode: PriceMode;
  discountOrder: DiscountOrder;
  /** A money amount taken off the lines in proportion to their size. */
  discount?: string;
  lines: TaxLineIn[];
  defaultRate?: string;
  reverseCharge?: boolean;
  rounding?: TaxRounding;
}
export interface TaxLineOut { id: string; gross: string; discount: string; net: string; tax: string; rate: string }
export interface RateGroup { rate: string; base: string; tax: string }
export interface TaxResult {
  lines: TaxLineOut[]; groups: RateGroup[];
  /** Goods and services before tax and after a before-tax discount. */
  net: string; tax: string;
  /** What is payable. Reverse charge: the net only. */
  total: string;
  /** Reverse charge only: the tax the buyer accounts for instead of paying it. */
  selfAssessed: string;
  errors: string[];
}

const ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), HUNDRED = BigInt(100);
const abs = (n: bigint) => (n < ZERO ? -n : n);
/** num / den rounded half away from zero. */
export function roundDiv(num: bigint, den: bigint): bigint {
  if (den === ZERO) return ZERO;
  const neg = (num < ZERO) !== (den < ZERO);
  const q = (abs(num) * TWO + abs(den)) / (abs(den) * TWO);
  return neg ? -q : q;
}
/** Splits `amount` over `weights` so the parts add up to it exactly (largest remainder; ties go to the earlier line). */
export function allocate(amount: bigint, weights: bigint[]): bigint[] {
  const total = weights.reduce((a, b) => a + b, ZERO);
  if (total <= ZERO || amount === ZERO) return weights.map(() => ZERO);
  const sign = amount < ZERO ? -ONE : ONE, a = abs(amount);
  const parts = weights.map((w) => (a * w) / total);
  let left = a - parts.reduce((x, y) => x + y, ZERO);
  const order = weights.map((w, i) => ({ i, r: (a * w) % total })).sort((x, y) => (x.r === y.r ? x.i - y.i : x.r > y.r ? -1 : 1));
  for (const { i } of order) { if (left <= ZERO) break; parts[i] += ONE; left -= ONE; }
  return parts.map((p) => p * sign);
}
/** Tax on an amount at `rate` percent. Exclusive: base × r/100. Inclusive: gross × r/(100+r). */
function taxOn(amount: bigint, rate: string, mode: PriceMode): bigint {
  const [r, places] = exact(rate), scale = BigInt(10) ** BigInt(places);
  return mode === "exclusive" ? roundDiv(amount * r, HUNDRED * scale) : roundDiv(amount * r, HUNDRED * scale + r);
}

export function computeTax(inp: TaxInput): TaxResult {
  const cur = inp.currency, errors: string[] = [];
  const f = (n: bigint) => fromMinor(n, cur);
  const rateOf = (l: TaxLineIn) => { const r = (l.rate ?? inp.defaultRate ?? "").trim(); if (!/^\d+(\.\d+)?$/.test(r)) { errors.push(`Line ${l.id} has no valid tax rate.`); return "0"; } return r; };
  const gross = inp.lines.map((l) => mulMinor(l.quantity, l.unitPrice, cur));
  const disc = toMinor(inp.discount ?? "0", cur);
  const sum = gross.reduce((a, b) => a + b, ZERO);
  if (disc < ZERO) errors.push("A discount cannot be negative.");
  if (sum > ZERO && disc > sum) errors.push("The discount is larger than the lines it applies to.");
  const share = allocate(disc > ZERO && disc <= sum ? disc : ZERO, gross.map((g) => (g > ZERO ? g : ZERO)));
  const rates = inp.lines.map(rateOf);
  // The amount tax is worked out on: after a before-tax discount, otherwise the full line.
  const basis = gross.map((g, i) => (inp.discountOrder === "before_tax" ? g - share[i] : g));
  const rounding = inp.rounding ?? "per_rate";
  const lineTax = new Array<bigint>(inp.lines.length).fill(ZERO);
  const groupsMap = new Map<string, { base: bigint; idx: number[] }>();
  basis.forEach((b, i) => { const g = groupsMap.get(rates[i]) ?? { base: ZERO, idx: [] }; g.base += b; g.idx.push(i); groupsMap.set(rates[i], g); });
  const groupTax = new Map<string, bigint>();
  for (const [rate, g] of groupsMap) {
    if (rounding === "per_line") { g.idx.forEach((i) => { lineTax[i] = taxOn(basis[i], rate, inp.mode); }); groupTax.set(rate, g.idx.reduce((a, i) => a + lineTax[i], ZERO)); }
    else { const t = taxOn(g.base, rate, inp.mode); groupTax.set(rate, t); allocate(t, g.idx.some((i) => basis[i] > ZERO) ? g.idx.map((i) => (basis[i] > ZERO ? basis[i] : ZERO)) : g.idx.map((i) => abs(basis[i]))).forEach((p, k) => { lineTax[g.idx[k]] = p; }); }
  }
  const taxTotal = [...groupTax.values()].reduce((a, b) => a + b, ZERO);
  const netLine = (i: number) => (inp.mode === "exclusive" ? basis[i] : basis[i] - lineTax[i]);
  const netTotal = inp.lines.reduce((a, _l, i) => a + netLine(i), ZERO);
  const reverse = !!inp.reverseCharge;
  const sumBasis = basis.reduce((a, b) => a + b, ZERO);
  // After-tax discount: tax stays on the undiscounted amount and the discount comes off what is payable.
  const afterTax = inp.discountOrder === "after_tax" && disc > ZERO && disc <= sum ? disc : ZERO;
  const payable = (inp.mode === "exclusive" ? sumBasis + (reverse ? ZERO : taxTotal) : sumBasis - (reverse ? taxTotal : ZERO)) - afterTax;
  return {
    lines: inp.lines.map((l, i) => ({ id: l.id, gross: f(gross[i]), discount: f(share[i]), net: f(netLine(i)), tax: f(reverse ? ZERO : lineTax[i]), rate: rates[i] })),
    groups: [...groupsMap].map(([rate, g]) => ({ rate, base: f(g.base), tax: f(reverse ? ZERO : groupTax.get(rate)!) })),
    net: f(netTotal), tax: f(reverse ? ZERO : taxTotal), total: f(payable), selfAssessed: f(reverse ? taxTotal : ZERO), errors,
  };
}

/** Which kind of tax a country calls its sales tax, for labels. */
const LABELS: Record<string, string> = { NL: "BTW", BE: "BTW", DE: "MwSt", AT: "USt", AU: "GST", NZ: "GST", SG: "GST", CA: "GST", IN: "GST", GB: "VAT", IE: "VAT", FR: "TVA", ES: "IVA", IT: "IVA", PT: "IVA", CH: "MWST", NO: "MVA" };
/** Countries outside the VAT table: standard rate and reduced rates (percent). A rate outside the list is a question, not a verdict. */
const EXTRA: Record<string, { standard: string; reduced: string[] }> = {
  AU: { standard: "10", reduced: [] }, NZ: { standard: "15", reduced: [] }, SG: { standard: "9", reduced: [] }, CA: { standard: "5", reduced: [] }, CH: { standard: "8.1", reduced: ["2.6", "3.8"] }, NO: { standard: "25", reduced: ["15", "12"] },
};
export const taxLabel = (country: string): string => LABELS[country.toUpperCase()] ?? "VAT";
export type RateKind = "standard" | "reduced" | "zero" | "unusual" | "unknown_country";
export interface RateCheck { ok: boolean; kind: RateKind; label: string; usual: string[] }
/** Is this rate one the country uses? `confirmed` (rates the person has confirmed) replaces the built-in table. */
export function validateTaxRate(country: string, rate: string, confirmed?: string[]): RateCheck {
  const c = country.toUpperCase(), label = taxLabel(c), t = COUNTRY_RATES[c] ?? EXTRA[c];
  const usual = confirmed?.length ? confirmed : t ? [t.standard, ...t.reduced] : [];
  if (!/^\d+(\.\d+)?$/.test(rate.trim())) return { ok: false, kind: "unusual", label, usual };
  const same = (a: string, b: string) => { const [x, i] = exact(a), [y, j] = exact(b), k = Math.max(i, j); return x * BigInt(10) ** BigInt(k - i) === y * BigInt(10) ** BigInt(k - j); };
  if (same(rate, "0")) return { ok: true, kind: "zero", label, usual };
  if (!usual.length) return { ok: false, kind: "unknown_country", label, usual };
  if (same(rate, usual[0])) return { ok: true, kind: "standard", label, usual };
  if (usual.slice(1).some((u) => same(rate, u))) return { ok: true, kind: "reduced", label, usual };
  return { ok: false, kind: "unusual", label, usual };
}

export interface TaxDelta { stated: string; computed: string; delta: string; within: boolean }
/** Stated vs recomputed tax and total, to the minor unit. `allowance` is the rounding slack in minor units (default 1 per rate group). */
export function compareToStated(res: TaxResult, stated: { tax: string; total: string; currency: string }, allowance?: number): { tax: TaxDelta; total: TaxDelta } {
  const cur = stated.currency, slack = BigInt(allowance ?? Math.max(1, res.groups.length));
  const one = (s: string, c: string): TaxDelta => { const d = toMinor(s, cur) - toMinor(c, cur); return { stated: s, computed: c, delta: fromMinor(d, cur), within: abs(d) <= slack }; };
  return { tax: one(stated.tax, res.tax), total: one(stated.total, res.total) };
}
