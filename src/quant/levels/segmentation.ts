/**
 * Level 9: splits a bill history into stretches with one usual amount each, by penalised dynamic programming
 * (optimal partitioning: the exact answer PELT reaches with pruning). Histories are short, so O(n²) is cheap.
 */
import { assertCents, diffSigma, median } from "./cents";

export interface Segment { start: number; end: number; /** Median of the stretch. */ levelCents: number }

export function segment(cents: number[], minLength = 2): Segment[] {
  assertCents(cents);
  const n = cents.length;
  if (!n) return [];
  // A median of three removes a lone spike and keeps a real step exactly where it is; each end borrows its two neighbours.
  const y = n < 3 ? cents : cents.map((_, i) => { const at = Math.min(n - 2, Math.max(1, i)); return median([cents[at - 1], cents[at], cents[at + 1]]); });
  const sigma = Math.max(diffSigma(cents), 0.005 * Math.abs(median(cents)), 1);
  const penalty = 3 * sigma * sigma * Math.log(Math.max(2, n));
  const centre = median(y), s1 = [0], s2 = [0];
  for (const v of y) { s1.push(s1[s1.length - 1] + v - centre); s2.push(s2[s2.length - 1] + (v - centre) ** 2); }
  const cost = (a: number, b: number) => s2[b] - s2[a] - (s1[b] - s1[a]) ** 2 / (b - a);
  const best = [-penalty, ...Array<number>(n).fill(Infinity)], back = Array<number>(n + 1).fill(0);
  for (let t = 1; t <= n; t++) for (let s = 0; s <= t - 1; s++) {
    if (s > 0 && (s < minLength || t - s < minLength)) continue;
    const v = best[s] + Math.max(0, cost(s, t)) + penalty;
    if (v < best[t] - 1e-6) { best[t] = v; back[t] = s; }
  }
  const out: Segment[] = [];
  for (let t = n; t > 0; t = back[t]) out.unshift({ start: back[t], end: t - 1, levelCents: Math.round(median(cents.slice(back[t], t))) });
  return out;
}
