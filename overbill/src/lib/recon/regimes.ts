/**
 * Is a vendor's new amount the new normal, or a one-off? Bayesian online changepoint detection (Adams and MacKay, 2007) over the
 * log of each bill's net charge, with an explicit outlier share so that a single odd bill is not mistaken for a new price.
 * Statistics use floating point; no money amount is computed from them.
 */
import { netOf } from "../audit/history";
import { billsByVendor, make, type ReconFinding } from "./common";
import type { Invoice, Vendor } from "../types";

export const HAZARD = 1 / 20, OUTLIER_SHARE = 0.05, OUTLIER_SD = 0.5, PRIOR_SD = 0.5;
export const MIN_SERIES = 6, MAX_SERIES = 60, MIN_SIGMA = 0.02;
/** A change this many bills old is simply the price now. */
export const MAX_SHIFT_AGE = 12;
export const SHIFT_PROB = 0.8, MIN_STEP = 0.05, SPIKE_STEP = 0.1;

export interface Regimes {
  /** Where the current level began (index into the series), 0 when it never changed. */
  start: number;
  /** Posterior probability that the current level began within one bill of `start`. */
  probability: number;
  /** Relative change of the current level against the one before it. */
  step: number;
  /** Indexes of single bills far from the level around them, which then came back. */
  spikes: number[];
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const normal = (x: number, mean: number, sd: number) => Math.exp(-0.5 * ((x - mean) / sd) ** 2) / (sd * Math.sqrt(2 * Math.PI));

/** `values` are positive amounts in date order. */
export function regimes(values: number[]): Regimes | null {
  if (values.length < MIN_SERIES || values.some((v) => !(v > 0))) return null;
  const x = values.map(Math.log);
  // Noise from neighbouring differences: a few level changes do not move the median.
  const sigma = Math.max(MIN_SIGMA, 1.0484 * median(x.slice(1).map((v, i) => Math.abs(v - x[i]))));
  interface Run { start: number; p: number; precision: number; mean: number }
  const fresh = (start: number, p: number): Run => ({ start, p, precision: 1 / PRIOR_SD ** 2, mean: x[0] });
  let runs: Run[] = [fresh(0, 1)];
  x.forEach((v, t) => {
    const like = (r: Run) => (1 - OUTLIER_SHARE) * normal(v, r.mean, Math.sqrt(sigma ** 2 + 1 / r.precision)) + OUTLIER_SHARE * normal(v, r.mean, OUTLIER_SD);
    const next = runs.map((r) => ({ ...r, p: r.p * like(r) * (t ? 1 - HAZARD : 1) }));
    // A new run is judged on the same broad prior wherever it starts, centred on the bill that opens it.
    if (t) next.push({ ...fresh(t, HAZARD * normal(0, 0, PRIOR_SD)), mean: v });
    const total = next.reduce((a, r) => a + r.p, 0) || 1;
    runs = next.map((r) => {
      // The bill moves a run's level only as far as it looks like it belongs to it.
      const inlier = ((1 - OUTLIER_SHARE) * normal(v, r.mean, Math.sqrt(sigma ** 2 + 1 / r.precision))) / (like(r) || 1);
      const w = (inlier || 0) / sigma ** 2;
      return { start: r.start, p: r.p / total, precision: r.precision + w, mean: (r.mean * r.precision + v * w) / (r.precision + w) };
    });
  });
  const best = runs.reduce((a, b) => (b.p > a.p ? b : a));
  const start = best.start;
  const probability = Math.min(1, runs.filter((r) => Math.abs(r.start - start) <= 1 && (start === 0) === (r.start === 0)).reduce((a, r) => a + r.p, 0));
  const level = (from: number, to: number) => median(values.slice(from, to));
  const step = start ? level(start, values.length) / level(Math.max(0, start - 6), start) - 1 : 0;
  const spikes = values.flatMap((v, i) => {
    if (i < 1 || i > values.length - 2) return [];
    const around = median([values[i - 1], values[i + 1]]);
    return Math.abs(v / around - 1) >= SPIKE_STEP && Math.abs(values[i + 1] / values[i - 1] - 1) < MIN_STEP ? [i] : [];
  });
  return { start, probability, step, spikes };
}

export function regimeFindings(invoices: Invoice[], vendors: Vendor[] = []): ReconFinding[] {
  const variable = new Set(vendors.filter((v) => v.billing === "variable").map((v) => v.id)), out: ReconFinding[] = [];
  for (const all of billsByVendor(invoices).values()) {
    const bills = all.filter((b) => netOf(b).gt(0)).slice(-MAX_SERIES);
    if (!bills.length || variable.has(bills[0].vendorId)) continue;
    const r = regimes(bills.map((b) => netOf(b).toNumber()));
    if (!r) continue;
    const after = bills.length - r.start, pct = `${r.step > 0 ? "+" : ""}${(r.step * 100).toFixed(1)}%`;
    if (r.start && after >= 2 && after <= MAX_SHIFT_AGE && r.probability >= SHIFT_PROB && Math.abs(r.step) >= MIN_STEP) {
      const first = bills[r.start];
      out.push(make(first, { key: first.id, kind: "regime_shift", severity: r.step > 0 ? "medium" : "low", title: `A new level since ${first.number}: ${pct}`,
        detail: `${first.vendorName}'s bills have stayed at a new level for ${after} bills. This is not a one-off.`, expected: "The earlier level", actual: `${pct} since ${first.date}`, amount: "0.00",
        evidence: [`Probability of a lasting change: ${Math.round(r.probability * 100)}%`, `${after} bills from ${first.date}`], uncertainty: "An agreed price change, more seats or a new plan would look the same." }));
    }
    for (const i of r.spikes.filter((n) => n >= bills.length - 3)) {
      const b = bills[i];
      out.push(make(b, { key: b.id, kind: "one_off_spike", severity: "low", title: `A one-off amount: ${b.number}`,
        detail: `This bill is far from the ones before and after it, which agree with each other.`, expected: "The usual level", actual: `Out of line on ${b.date}`, amount: "0.00",
        evidence: [`Before: ${bills[i - 1].number}`, `After: ${bills[i + 1].number}`], uncertainty: "A one-off order or a correction would explain it." }));
    }
  }
  return out;
}
