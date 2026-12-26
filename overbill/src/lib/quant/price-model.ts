/**
 * Per-vendor price baselines. A new vendor has too little history to say what is normal, so it borrows from the vendors in its category
 * (shrinkage); a vendor with a long history relies on itself. The next bill is forecast with an interval, and a step change is told apart
 * from drift with a permutation test. Works on series of net amounts (numbers, for the statistics only); money itself never passes through here.
 */
import type { Invoice } from "../types";
import { netOf } from "../audit/history";
import { levelShift, mean, predictionInterval, seedOf, shrink } from "./stats-core";

export const netSeries = (invoices: Invoice[]): number[] => invoices.filter((i) => !i.isCredit).map((i) => netOf(i).toNumber()).filter((v) => v > 0);
const logChanges = (s: number[]): number[] => s.slice(1).map((v, i) => Math.log(v / s[i]));

/** The category's typical month-to-month change in log terms, pooled over every vendor in it (0 if there is nothing to pool). */
export function categoryDrift(others: number[][]): number { const all = others.flatMap(logChanges); return all.length ? mean(all) : 0; }

/** This vendor's expected month-to-month change: its own history leaning on its category's, more or less depending on how many bills it has. */
export function vendorDrift(series: number[], categoryMean: number, priorWeight = 4): { drift: number; selfWeight: number } {
  const s = shrink(logChanges(series), categoryMean, priorWeight);
  return { drift: s.mean, selfWeight: s.weight };
}

export interface Forecast { point: number; lo: number; hi: number; n: number; basis: "own" | "category" }

/**
 * The next bill's expected net with a 95 % band. With fewer than four earlier bills there is nothing to measure spread from, so there is no
 * forecast (null) rather than an invented one. A young vendor's centre is pulled toward its category's drift.
 */
export function forecastNext(series: number[], categoryMean = 0): Forecast | null {
  const pi = predictionInterval(series);
  if (!pi) return null;
  const { drift, selfWeight } = vendorDrift(series, categoryMean), last = series[series.length - 1];
  const centre = last * Math.exp(drift), shift = centre / pi.point;
  return { point: centre, lo: pi.lo * shift, hi: pi.hi * shift, n: pi.n, basis: selfWeight >= 0.7 ? "own" : "category" };
}

/** Whether this bill's net falls outside the band forecast from the vendor's earlier bills. */
export function outsideForecast(prior: number[], actual: number, categoryMean = 0): { outside: boolean; direction: "above" | "below" | "within"; forecast: Forecast } | null {
  const f = forecastNext(prior, categoryMean);
  if (!f || !(actual > 0)) return null;
  return { outside: actual > f.hi || actual < f.lo, direction: actual > f.hi ? "above" : actual < f.lo ? "below" : "within", forecast: f };
}

/** A step change in the vendor's price, with where it began. Separate from steady drift, which a step test would also notice but is not a hike. */
export function priceStep(series: number[], id: string): { at: number; pct: number; p: number } | null {
  const r = levelShift(series, { seed: seedOf(id) });
  return r ? { at: r.at, pct: (Math.exp(r.shift) - 1) * 100, p: r.p } : null;
}
