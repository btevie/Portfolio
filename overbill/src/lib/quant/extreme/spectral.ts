import { mean, median, seededRng } from "./core";

export const MAX_SERIES = 120;

/** Removes a Theil–Sen trend (median of pairwise slopes), so a steady price rise is not read as a cycle. */
export function detrend(x: number[]): number[] {
  const slopes: number[] = [];
  for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) slopes.push((x[j] - x[i]) / (j - i));
  const s = slopes.length ? median(slopes) : 0;
  return x.map((v, i) => v - s * i);
}

export interface Spectrum { power: number[]; dominantPeriod: number | null; leakage: number }

/** Hann-windowed discrete Fourier power for frequencies 1..n/2. Leakage = share of power outside the peak bin and its neighbours. */
export function spectrum(x: number[]): Spectrum {
  const n = x.length, m = mean(x);
  const w = x.map((v, i) => (v - m) * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n)));
  const power: number[] = [];
  for (let k = 1; k <= Math.floor(n / 2); k++) {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) { re += w[i] * Math.cos((2 * Math.PI * k * i) / n); im -= w[i] * Math.sin((2 * Math.PI * k * i) / n); }
    power.push(re * re + im * im);
  }
  const total = power.reduce((a, b) => a + b, 0);
  if (!(total > 1e-9)) return { power, dominantPeriod: null, leakage: 0 };
  const peak = power.indexOf(Math.max(...power));
  const near = power.slice(Math.max(0, peak - 1), peak + 2).reduce((a, b) => a + b, 0);
  return { power, dominantPeriod: n / (peak + 1), leakage: 1 - near / total };
}

/** Share of detail energy per Haar level (level 1 = bill-to-bill changes). Odd tails are carried to the next level. */
export function haarEnergy(x: number[]): number[] {
  let a = [...x];
  const energy: number[] = [];
  while (a.length >= 2) {
    const next: number[] = [];
    let e = 0;
    for (let i = 0; i + 1 < a.length; i += 2) { next.push((a[i] + a[i + 1]) / Math.SQRT2); e += (a[i] - a[i + 1]) ** 2 / 2; }
    if (a.length % 2) next.push(a[a.length - 1]);
    energy.push(e); a = next;
  }
  const total = energy.reduce((p, q) => p + q, 0);
  return total > 1e-9 ? energy.map((e) => e / total) : energy.map(() => 0);
}

interface Split { period: number; phase: number; r2: number; contrast: number }

function bestSplit(x: number[]): Split | null {
  const n = x.length, m = mean(x), total = x.reduce((a, v) => a + (v - m) ** 2, 0);
  if (!(total > 1e-9)) return null;
  let best: Split | null = null;
  const all = x.reduce((a, v) => a + v, 0);
  for (let p = 2; p <= Math.floor(n / 2); p++) {
    // One pass per period collects every phase, so the shuffling test stays quick on long histories.
    const sums = new Array<number>(p).fill(0), counts = new Array<number>(p).fill(0);
    for (let i = 0; i < n; i++) { sums[i % p] += x[i]; counts[i % p]++; }
    for (let phase = 0; phase < p; phase++) {
      const k = counts[phase];
      if (k < 2 || n - k < 2) continue;
      const a = sums[phase] / k, b = (all - sums[phase]) / (n - k);
      if (a <= b) continue;
      const r2 = (k * (a - m) ** 2 + (n - k) * (b - m) ** 2) / total;
      if (!best || r2 > best.r2 + 1e-12) best = { period: p, phase, r2, contrast: 0 };
    }
  }
  if (best) { const { period, phase } = best; best.contrast = median(x.filter((_, i) => i % period === phase)) - median(x.filter((_, i) => i % period !== phase)); }
  return best;
}

export interface Cycle {
  period: number;
  /** Zero-based position (oldest first) of the first high bill. */
  phase: number;
  /** Typical extra on the high bills, in the series' own integer unit. */
  extra: number;
  explained: number;
  /** Seeded permutation p-value: how often shuffled bills look at least this periodic, over every period tried. */
  pValue: number;
  /** Whether the newest value is one of the high ones. */
  hitsLatest: boolean;
}

/** Looks for "every p-th one is higher". Null when there are too few points (< 6), no variance, or nothing beats shuffling. */
export function findCycle(series: number[], opts: { minExtra?: number; seed?: string; permutations?: number } = {}): Cycle | null {
  const x = series.slice(-MAX_SERIES);
  if (x.length < 6) return null;
  const d = detrend(x), best = bestSplit(d);
  const floor = opts.minExtra ?? Math.max(1, 0.02 * Math.abs(median(x)));
  if (!best || best.r2 < 0.5 || best.contrast < floor) return null;
  const rng = seededRng(`cycle:${opts.seed ?? ""}:${x.join(",")}`), B = opts.permutations ?? 499;
  let beats = 0;
  for (let b = 0; b < B; b++) {
    const s = [...d];
    for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
    const other = bestSplit(s);
    if (other && other.r2 >= best.r2 - 1e-12) beats++;
  }
  const pValue = (beats + 1) / (B + 1);
  if (pValue > 0.05) return null;
  return { period: best.period, phase: best.phase, extra: Math.round(best.contrast), explained: best.r2, pValue, hitsLatest: (x.length - 1) % best.period === best.phase };
}
