/** Exact first and second derivatives by second-order forward-mode dual numbers. */
export interface Dual { v: number; g: number[]; H: number[][] }

const build = (n: number, v: number, g: (i: number) => number, H: (i: number, j: number) => number): Dual => ({ v, g: Array.from({ length: n }, (_, i) => g(i)), H: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => H(i, j))) });
export const variables = (x: number[]) => x.map((v, k) => build(x.length, v, (i) => (i === k ? 1 : 0), () => 0));
export const constant = (v: number, n: number) => build(n, v, () => 0, () => 0);
export const add = (a: Dual, b: Dual) => build(a.g.length, a.v + b.v, (i) => a.g[i] + b.g[i], (i, j) => a.H[i][j] + b.H[i][j]);
export const mul = (a: Dual, b: Dual) => build(a.g.length, a.v * b.v, (i) => a.g[i] * b.v + a.v * b.g[i], (i, j) => a.H[i][j] * b.v + a.g[i] * b.g[j] + a.g[j] * b.g[i] + a.v * b.H[i][j]);
/** f(a), given f, f' and f'' at a.v. */
export const chain = (a: Dual, f: number, d: number, dd: number) => build(a.g.length, f, (i) => d * a.g[i], (i, j) => dd * a.g[i] * a.g[j] + d * a.H[i][j]);
export function softplus(a: Dual, s: number): Dual {
  const t = a.v / s, p = 1 / (1 + Math.exp(-t));
  return chain(a, s * (Math.max(t, 0) + Math.log1p(Math.exp(-Math.abs(t)))), p, (p * (1 - p)) / s);
}

export interface RiskInput {
  /** Net amount billed, and the net amount the usual unit prices give for the same quantities. */
  billed: number; usual: number;
  taxRate: number; usualTaxRate: number;
  /** Assumptions, not measured. */
  winProb: number; halfLifeDays: number; delayDays: number;
}
export const PARAMS = ["price", "quantity", "tax", "delay"] as const;

/**
 * theta = (unit-price factor, quantity factor, tax rate, days of delay).
 * Risk is the smoothed gross excess over usual prices at usual tax; recovery is risk times a win chance that halves every half-life.
 */
export function riskModel(r: RiskInput, theta: Dual[]): { risk: Dual; recovery: Dual } {
  const [price, qty, tax, delay] = theta, n = theta.length, k = (v: number) => constant(v, n);
  const gross = mul(mul(k(r.billed), mul(price, qty)), add(k(1), tax));
  const fair = mul(mul(k(r.usual), qty), k(1 + r.usualTaxRate));
  const risk = softplus(add(gross, mul(k(-1), fair)), Math.max(0.01, 0.01 * r.usual * (1 + r.usualTaxRate)));
  const decay = -Math.LN2 / r.halfLifeDays, e = Math.exp(decay * delay.v);
  return { risk, recovery: mul(risk, mul(k(r.winProb), chain(delay, e, decay * e, decay * decay * e))) };
}
export const greeks = (r: RiskInput) => riskModel(r, variables([1, 1, r.taxRate, r.delayDays]));
