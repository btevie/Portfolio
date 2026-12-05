import { gaussian, median, quantile, seededRng } from "./core";

/**
 * A billing curve from usage to money. Units are plain numbers; prices are integer millionths of a currency unit per usage unit;
 * every amount that comes out is integer cents. Order: marginal tiers → volume discount → flat fee → progressive tax → compound late fee.
 */
export interface PricingCurve {
  tiers: { upTo?: number; priceMicros: number }[];
  included?: number;
  /** Discount on the whole usage charge once usage reaches `from`. The highest matching step applies. */
  volumeDiscounts?: { from: number; bps: number }[];
  fixedFeeCents?: number;
  /** Progressive bands on the pre-tax amount: each rate applies only to the slice inside its band. */
  taxBands?: { upToCents?: number; bps: number }[];
  lateFee?: { bpsPerPeriod: number; periods: number };
}

/** One usage unit costs one cent: the neutral curve when no contract tariff is known (state = amount in cents). */
export const IDENTITY_CURVE: PricingCurve = { tiers: [{ priceMicros: 10_000 }] };

export function priceCurve(units: number, c: PricingCurve): number {
  const u = Math.max(0, Number.isFinite(units) ? units : 0);
  let left = Math.max(0, u - (c.included ?? 0)), floor = 0, micros = 0;
  for (const t of c.tiers) {
    const size = t.upTo === undefined ? left : Math.min(left, t.upTo - floor);
    micros += size * t.priceMicros;
    left -= size;
    if (t.upTo !== undefined) floor = t.upTo;
    if (left <= 0) break;
  }
  let cents = Math.round(micros / 10_000);
  const step = [...(c.volumeDiscounts ?? [])].filter((s) => u >= s.from).sort((a, b) => b.from - a.from)[0];
  if (step) cents -= Math.round((cents * step.bps) / 10_000);
  cents += c.fixedFeeCents ?? 0;
  if (c.taxBands?.length) {
    let lower = 0, tax = 0;
    for (const b of c.taxBands) {
      const upper = b.upToCents ?? Infinity;
      if (cents > lower) tax += Math.round(((Math.min(cents, upper) - lower) * b.bps) / 10_000);
      lower = upper;
    }
    cents += tax;
  }
  for (let i = 0; i < (c.lateFee?.periods ?? 0); i++) cents += Math.round((cents * c.lateFee!.bpsPerPeriod) / 10_000);
  return cents;
}

/** Usage that would produce `cents` (bisection). Where the curve jumps over the amount, the jump point is returned. */
export function invertCurve(cents: number, c: PricingCurve): number {
  let lo = 0, hi = 1;
  while (priceCurve(hi, c) < cents && hi < 1e13) hi *= 2;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (priceCurve(mid, c) < cents) lo = mid; else hi = mid; }
  return hi;
}

interface Noise { x0: number; q: number; r: number }
/** Noise levels from robust statistics of the history; floors keep a perfectly flat history from collapsing to zero variance. */
function noise(history: number[], c: PricingCurve): Noise {
  const levels = history.map((v) => invertCurve(v, c));
  const diffs = levels.slice(1).map((v, i) => v - levels[i]);
  const m = median(diffs), mad = 1.4826 * median(diffs.map((d) => Math.abs(d - m)));
  const x0 = levels[0];
  return { x0, q: Math.max(mad, 0.005 * Math.abs(median(levels)), 1e-6) ** 2, r: Math.max(1, 0.005 * Math.abs(median(history))) ** 2 };
}

export interface Prediction { predictedCents: number; sdCents: number; z: number }

/** Scalar unscented Kalman filter (alpha 1, beta 0, kappa 2) over a random-walk usage level observed through the curve. */
export function ukfPredict(history: number[], observed: number, curve: PricingCurve = IDENTITY_CURVE): Prediction | null {
  if (history.length < 3) return null;
  const { x0, q, r } = noise(history, curve);
  const lambda = 2, w = [lambda / (1 + lambda), 0.5 / (1 + lambda), 0.5 / (1 + lambda)];
  let x = x0, P = q * 4;
  const project = () => {
    const spread = Math.sqrt((1 + lambda) * P), pts = [x, x + spread, x - spread];
    const zs = pts.map((p) => priceCurve(p, curve));
    const z = zs.reduce((a, v, i) => a + w[i] * v, 0);
    const S = zs.reduce((a, v, i) => a + w[i] * (v - z) ** 2, r);
    const cross = pts.reduce((a, p, i) => a + w[i] * (p - x) * (zs[i] - z), 0);
    return { z, S, cross };
  };
  for (const y of history.slice(1)) {
    P += q;
    const { z, S, cross } = project();
    const K = cross / S;
    x = Math.max(0, x + K * (y - z));
    P = Math.max(P - K * K * S, q * 1e-6);
  }
  P += q;
  const { z, S } = project();
  const sd = Math.sqrt(S);
  return { predictedCents: Math.round(z), sdCents: Math.max(1, Math.round(sd)), z: (observed - z) / sd };
}

export interface ParticlePosterior {
  p05: number; p50: number; p95: number;
  /** Share of the predictive distribution at or below the observed amount. */
  percentile: number;
  excessOverP95Cents: number;
  histogram: { fromCents: number; toCents: number; share: number }[];
  particles: number;
}

/** Indices kept by systematic resampling: one random offset, then evenly spaced picks through the cumulative weights. */
export function systematicResample(weights: number[], offset: number): number[] {
  const n = weights.length, total = weights.reduce((a, b) => a + b, 0);
  if (!n || !(total > 0)) return weights.map((_, i) => i);
  const out: number[] = [];
  let i = 0, cum = weights[0] / total;
  for (let k = 0; k < n; k++) {
    const u = (offset + k) / n;
    while (u > cum && i < n - 1) cum += weights[++i] / total;
    out.push(i);
  }
  return out;
}

/** Bootstrap particle filter. Student-t weights (3 df) so one wild bill cannot wipe out every particle. */
export function particleFilter(history: number[], observed: number, curve: PricingCurve = IDENTITY_CURVE, seed = "overbill", n = 1000): ParticlePosterior | null {
  if (history.length < 3 || n < 10) return null;
  const { x0, q, r } = noise(history, curve);
  const rng = seededRng(`pf:${seed}:${history.join(",")}`);
  const sq = Math.sqrt(q), sr = Math.sqrt(r);
  let xs = Array.from({ length: n }, () => Math.max(0, x0 + 2 * sq * gaussian(rng)));
  for (const y of history.slice(1)) {
    xs = xs.map((x) => Math.max(0, x + sq * gaussian(rng)));
    const logw = xs.map((x) => -2 * Math.log1p(((y - priceCurve(x, curve)) / sr) ** 2 / 3));
    const top = logw.reduce((a, b) => Math.max(a, b), -Infinity);
    const keep = systematicResample(logw.map((l) => Math.exp(l - top)), rng());
    xs = keep.map((i) => xs[i]);
  }
  const pred = xs.map((x) => priceCurve(Math.max(0, x + sq * gaussian(rng)), curve) + Math.round(sr * gaussian(rng))).sort((a, b) => a - b);
  const p05 = Math.round(quantile(pred, 0.05)), p50 = Math.round(quantile(pred, 0.5)), p95 = Math.round(quantile(pred, 0.95));
  const lo = pred[0], width = Math.max(1, Math.ceil((pred[n - 1] - lo + 1) / 12));
  const histogram = Array.from({ length: 12 }, (_, i) => ({ fromCents: lo + i * width, toCents: lo + (i + 1) * width - 1, share: 0 }));
  for (const v of pred) histogram[Math.min(11, Math.floor((v - lo) / width))].share += 1 / n;
  return { p05, p50, p95, percentile: pred.filter((v) => v <= observed).length / n, excessOverP95Cents: Math.max(0, observed - p95), histogram, particles: n };
}
