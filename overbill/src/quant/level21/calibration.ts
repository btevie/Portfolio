/**
 * Level 21: how good were past probability calls, and whether there is enough behind a new one to print it as a number.
 */
import { neumaierSum } from "../level19/stable";

/** A probability that was stated, and whether the thing then happened. */
export interface Resolved { p: number; happened: boolean }

/** Fewer observations than this and a percentage reads more precise than it is: one of them moves it 5 points or more. */
export const MIN_RELIABLE = 20;

const usable = (r: readonly Resolved[]) => r.filter((x) => Number.isFinite(x.p) && x.p >= 0 && x.p <= 1);

/** Mean squared gap between the stated probability and the outcome. 0 is perfect; always saying 50% scores 0.25. */
export function brierScore(results: readonly Resolved[]): number | null {
  const r = usable(results);
  return r.length ? neumaierSum(r.map((x) => (x.p - (x.happened ? 1 : 0)) ** 2)) / r.length : null;
}

export interface Bin { lo: number; hi: number; n: number; meanP: number; rate: number }

/** Stated against observed, in equal-width probability bins. Empty bins are left out. */
export function reliabilityBins(results: readonly Resolved[], bins = 5): Bin[] {
  const r = usable(results);
  return Array.from({ length: bins }, (_, i) => {
    const mine = r.filter((x) => Math.min(bins - 1, Math.floor(x.p * bins)) === i);
    return { lo: i / bins, hi: (i + 1) / bins, n: mine.length, meanP: mine.length ? neumaierSum(mine.map((x) => x.p)) / mine.length : 0, rate: mine.length ? mine.filter((x) => x.happened).length / mine.length : 0 };
  }).filter((b) => b.n);
}

export interface Calibration {
  n: number; brier: number; baseRate: number;
  /** 1 − Brier / Brier of always saying the base rate. Above 0 beats that; null when every outcome was the same. */
  skill: number | null;
  /** Count-weighted mean gap between stated and observed across the bins. */
  error: number;
  bins: Bin[];
}

export function calibration(results: readonly Resolved[], minN = MIN_RELIABLE): Calibration | null {
  const r = usable(results), n = r.length;
  if (!n || n < minN) return null;
  const brier = brierScore(r)!, baseRate = r.filter((x) => x.happened).length / n, ref = baseRate * (1 - baseRate), bins = reliabilityBins(r);
  return { n, brier, baseRate, skill: ref > 0 ? 1 - brier / ref : null, error: neumaierSum(bins.map((b) => (b.n / n) * Math.abs(b.meanP - b.rate))), bins };
}

export type Readout = { state: "OK"; p: number; n: number } | { state: "INSUFFICIENT_DATA"; n: number; need: number };

/** The only way a probability should reach the screen: below the floor, or if not a probability, there is no number. */
export function readout(p: number, n: number, minN = MIN_RELIABLE): Readout {
  return Number.isFinite(p) && p >= 0 && p <= 1 && n >= minN ? { state: "OK", p, n } : { state: "INSUFFICIENT_DATA", n, need: minN };
}
