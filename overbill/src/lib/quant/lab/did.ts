/**
 * Difference-in-differences on log bill totals: how much this vendor moved after a date, minus how much comparable vendors moved.
 * Without comparable vendors it is only a before/after comparison, and says so.
 */
import { mean } from "../extreme/core";

export interface Obs { date: string; cents: number }

export interface DidResult {
  /** Change in this vendor's geometric-mean bill, as a fraction. */
  ownChange: number;
  /** The same for the comparison vendors (averaged), or null when there are none. */
  controlChange: number | null;
  controls: number;
  /** ownChange net of controlChange, as a fraction. Equals ownChange with no controls. */
  effect: number;
  /** Extra cents per bill against what the bill would have been had it moved like the comparison vendors. */
  centsPerBill: number;
  /** Extra cents over the bills since the change. */
  totalCents: number;
  /** The effect re-estimated with one comparison vendor at a time: lowest and highest. */
  range: [number, number] | null;
  before: number;
  after: number;
}

const split = (rows: Obs[], on: string) => {
  const ok = rows.filter((r) => r.cents > 0);
  return { pre: ok.filter((r) => r.date < on), post: ok.filter((r) => r.date >= on) };
};
const logMean = (rows: Obs[]) => mean(rows.map((r) => Math.log(r.cents)));

export function diffInDiff(own: Obs[], others: Obs[][], changeDate: string): DidResult | null {
  const { pre, post } = split(own, changeDate);
  if (pre.length < 3 || post.length < 2) return null;
  const d = logMean(post) - logMean(pre);
  const moves = others.map((rows) => split(rows, changeDate)).filter((s) => s.pre.length >= 2 && s.post.length >= 2).map((s) => logMean(s.post) - logMean(s.pre));
  const control = moves.length ? mean(moves) : null;
  const effect = Math.expm1(d - (control ?? 0));
  const counterfactual = Math.exp(logMean(pre) + (control ?? 0));
  const centsPerBill = Math.round(Math.exp(logMean(post)) - counterfactual);
  const singles = moves.map((m) => Math.expm1(d - m));
  return {
    ownChange: Math.expm1(d), controlChange: control === null ? null : Math.expm1(control), controls: moves.length, effect, centsPerBill,
    totalCents: Math.round(post.reduce((a, r) => a + r.cents - counterfactual, 0)), range: singles.length >= 2 ? [Math.min(...singles), Math.max(...singles)] : null, before: pre.length, after: post.length,
  };
}
