/** SIR filter over (true rate, creep velocity, error bias). The scalar bill-total filter lives in lib/quant/extreme/filters; its resampler is reused here. */
import { neumaierSum } from "@/quant/level19/stable";
import { gaussian, quantile, seededRng } from "@/lib/quant/extreme/core";
import { systematicResample } from "@/lib/quant/extreme/filters";

export const MODEL = { jumpProb: 0.05, jumpSd: 0.2, biasDecay: 0.5, rateSd: 0.005, creepSd: 0.002, noiseSd: 0.01 } as const;
export interface State { rate: number; creep: number; bias: number }
export interface Band { mean: number; lo: number; hi: number }
export interface Step { rate: Band; creep: Band; bias: Band; jump: number; nEff: number; resampled: boolean }
export interface Filtered { steps: Step[]; weights: number[]; particles: State[] }

export const effectiveSize = (w: number[]) => 1 / w.reduce((s, v) => s + v * v, 0);

function band(values: number[], w: number[]): Band {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  let cum = 0, lo = values[order[0]], hi = values[order[order.length - 1]], seen = false;
  for (const i of order) { cum += w[i]; if (!seen && cum >= 0.05) { lo = values[i]; seen = true; } if (cum >= 0.95) { hi = values[i]; break; } }
  return { mean: neumaierSum(values.map((v, i) => v * w[i])), lo, hi };
}

/** Observations are rates relative to their usual level (1 = usual), oldest first. Student-t likelihood with 3 degrees of freedom. */
export function sirFilter(y: number[], { n = 2000, seed = "overbill-sir" } = {}): Filtered | null {
  if (y.length < 3 || n < 10 || !y.every(Number.isFinite)) return null;
  const rng = seededRng(`${seed}:${y.join(",")}`), early = quantile(y.slice(0, 3).sort((a, b) => a - b), 0.5);
  let xs: State[] = Array.from({ length: n }, () => ({ rate: early + 0.02 * gaussian(rng), creep: 0.01 * gaussian(rng), bias: 0 }));
  let w: number[] = new Array(n).fill(1 / n);
  const steps: Step[] = [];
  for (const [t, obs] of y.entries()) {
    const jumped: boolean[] = [];
    xs = xs.map((x, i) => {
      jumped[i] = t > 0 && rng() < MODEL.jumpProb;
      if (t === 0) return x;
      return { rate: x.rate + x.creep + MODEL.rateSd * gaussian(rng), creep: x.creep + MODEL.creepSd * gaussian(rng), bias: jumped[i] ? MODEL.jumpSd * gaussian(rng) : x.bias * MODEL.biasDecay };
    });
    const logw = xs.map((x, i) => Math.log(w[i]) - 2 * Math.log1p(((obs - x.rate - x.bias) / MODEL.noiseSd) ** 2 / 3));
    const top = logw.reduce((a, b) => Math.max(a, b), -Infinity), raw = logw.map((l) => Math.exp(l - top)), total = raw.reduce((a, b) => a + b, 0);
    w = raw.map((v) => v / total);
    const nEff = effectiveSize(w), resampled = nEff < n / 2;
    steps.push({ rate: band(xs.map((x) => x.rate), w), creep: band(xs.map((x) => x.creep), w), bias: band(xs.map((x) => x.bias), w), jump: Math.min(1, w.reduce((s, v, i) => (jumped[i] ? s + v : s), 0)), nEff, resampled });
    if (resampled) { xs = systematicResample(w, rng()).map((i) => xs[i]); w = new Array(n).fill(1 / n); }
  }
  return { steps, weights: w, particles: xs };
}
