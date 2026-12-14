/** Shannon transfer entropy between two series cut into quantile states, with a shuffle test for the plug-in bias. */
import { quantile, seededRng } from "@/lib/quant/extreme/core";

/** State = how many of the interior quantile cut points the value is strictly above, so a pile of equal values (e.g. no fee) stays in one state. */
export function quantileStates(x: number[], bins = 2): number[] {
  const sorted = [...x].sort((a, b) => a - b), cuts = Array.from({ length: bins - 1 }, (_, j) => quantile(sorted, (j + 1) / bins));
  return x.map((v) => cuts.filter((c) => v > c).length);
}

/** TE(X→Y) in bits with history lengths k (of Y) and l (of X): Σ p(y', yᵏ, xˡ) log₂ [ p(y' | yᵏ, xˡ) / p(y' | yᵏ) ]. */
export function transferEntropy(x: number[], y: number[], k = 1, l = 1): number {
  const n = Math.min(x.length, y.length), start = Math.max(k, l) - 1, count = new Map<string, number>();
  const bump = (key: string) => count.set(key, (count.get(key) ?? 0) + 1);
  const rows: [string, string, string][] = [];
  for (let t = start; t < n - 1; t++) {
    const yh = y.slice(t - k + 1, t + 1).join(","), xh = x.slice(t - l + 1, t + 1).join(","), yn = String(y[t + 1]);
    rows.push([yn, yh, xh]); bump(`a|${yn}|${yh}|${xh}`); bump(`b|${yh}|${xh}`); bump(`c|${yn}|${yh}`); bump(`d|${yh}`);
  }
  const N = rows.length;
  if (!N) return 0;
  let te = 0;
  for (const [yn, yh, xh] of rows) te += Math.log2((count.get(`a|${yn}|${yh}|${xh}`)! * count.get(`d|${yh}`)!) / (count.get(`b|${yh}|${xh}`)! * count.get(`c|${yn}|${yh}`)!));
  return Math.max(0, te / N);
}

export interface Direction { te: number; surrogate: number; effective: number; p: number }
/** The source is permuted `draws` times; the mean surrogate TE estimates the small-sample bias, and p is the share of permutations reaching the observed TE. */
export function directed(x: number[], y: number[], { k = 1, l = 1, draws = 200, seed = "overbill-te" } = {}): Direction {
  const te = transferEntropy(x, y, k, l), rng = seededRng(seed);
  let sum = 0, atLeast = 0;
  for (let b = 0; b < draws; b++) {
    const s = [...x];
    for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; }
    const v = transferEntropy(s, y, k, l);
    sum += v; if (v >= te - 1e-12) atLeast++;
  }
  const surrogate = sum / draws;
  return { te, surrogate, effective: Math.max(0, te - surrogate), p: (1 + atLeast) / (1 + draws) };
}

export interface Flow { n: number; xy: Direction; yx: Direction; delta: number; deltaEffective: number; leader: "x" | "y" | "none" }
/** ΔTE = TE(X→Y) − TE(Y→X). The leader is named only when its own direction beats the shuffle test (p < 0.05) and the other does not. */
export function flow(xRaw: number[], yRaw: number[], { bins = 2, ...opts }: { bins?: number; k?: number; l?: number; draws?: number; seed?: string } = {}): Flow | null {
  const n = Math.min(xRaw.length, yRaw.length);
  if (n < 10) return null;
  const x = quantileStates(xRaw.slice(-n), bins), y = quantileStates(yRaw.slice(-n), bins);
  const xy = directed(x, y, { ...opts, seed: `${opts.seed ?? "overbill-te"}:xy` }), yx = directed(y, x, { ...opts, seed: `${opts.seed ?? "overbill-te"}:yx` });
  const leader = xy.p < 0.05 && yx.p >= 0.05 ? "x" : yx.p < 0.05 && xy.p >= 0.05 ? "y" : "none";
  return { n, xy, yx, delta: xy.te - yx.te, deltaEffective: xy.effective - yx.effective, leader };
}
