import { assertCents, normCdf } from "../levels58/core";

export interface RankTest { statistic: number; p: number; method: "exact" | "normal"; n: number }

/** Midranks, doubled so that ties stay integers. */
function doubledRanks(v: number[]): number[] {
  const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]), out = new Array<number>(v.length);
  for (let i = 0; i < order.length;) {
    let j = i; while (j < order.length && order[j][0] === order[i][0]) j++;
    for (let k = i; k < j; k++) out[order[k][1]] = i + j + 1;
    i = j;
  }
  return out;
}
/** Σ(t³ − t) over groups of tied values. */
function tieSum(v: number[]): number {
  const c = new Map<number, number>();
  for (const x of v) c.set(x, (c.get(x) ?? 0) + 1);
  return [...c.values()].reduce((s, t) => s + t ** 3 - t, 0);
}
const normalP = (dist: number, variance: number) => (variance > 0 ? Math.min(1, 2 * (1 - normCdf(Math.max(0, dist - 0.5) / Math.sqrt(variance)))) : 1);

/** Exact distribution of a rank sum: `count[k][s]` ways to pick k of the ranks with total s. */
function subsetSums(ranks: number[], pick: number): number[] {
  const max = ranks.reduce((a, b) => a + b, 0), dp = Array.from({ length: pick + 1 }, () => new Array<number>(max + 1).fill(0));
  dp[0][0] = 1;
  for (const r of ranks) for (let k = pick; k >= 1; k--) for (let s = max; s >= r; s--) dp[k][s] += dp[k - 1][s - r];
  return dp[pick];
}

/**
 * Mann–Whitney U (Wilcoxon rank-sum): do two sets of bills come from the same distribution? Two-sided. U = R_a − n_a(n_a+1)/2.
 * Exact permutation distribution (ties included) up to 40 bills, then the tie-corrected normal approximation.
 */
export function mannWhitney(a: readonly number[], b: readonly number[]): RankTest | null {
  assertCents(a); assertCents(b);
  const m = a.length, n = b.length, N = m + n;
  if (!m || !n) return null;
  const all = [...a, ...b], ranks = doubledRanks(all), sumA = ranks.slice(0, m).reduce((s, v) => s + v, 0);
  const U = sumA / 2 - (m * (m + 1)) / 2, centre = m * (N + 1); // expected doubled rank sum
  if (N <= 40) {
    const dist = subsetSums(ranks, m), obs = Math.abs(sumA - centre);
    let hit = 0, total = 0;
    dist.forEach((w, s) => { total += w; if (Math.abs(s - centre) >= obs) hit += w; });
    return { statistic: U, p: hit / total, method: "exact", n: N };
  }
  const variance = ((m * n) / 12) * (N + 1 - tieSum(all) / (N * (N - 1)));
  return { statistic: U, p: normalP(Math.abs(U - (m * n) / 2), variance), method: "normal", n: N };
}

/**
 * Wilcoxon signed-rank on paired differences (cents), for example this year's month minus last year's. Zero differences are
 * dropped. statistic = W+, the rank sum of the increases. Exact up to 40 pairs, then normal with the tie correction.
 */
export function signedRank(diffs: readonly number[]): RankTest | null {
  assertCents(diffs);
  const d = diffs.filter((v) => v !== 0), n = d.length;
  if (!n) return null;
  const mags = d.map(Math.abs), ranks = doubledRanks(mags), plus = ranks.reduce((s, r, i) => (d[i] > 0 ? s + r : s), 0), total = n * (n + 1);
  if (n <= 40) {
    const dp = new Array<number>(total + 1).fill(0); dp[0] = 1;
    for (const r of ranks) for (let s = total; s >= r; s--) dp[s] += dp[s - r];
    const obs = Math.abs(plus - total / 2);
    let hit = 0;
    dp.forEach((w, s) => { if (Math.abs(s - total / 2) >= obs) hit += w; });
    return { statistic: plus / 2, p: hit / 2 ** n, method: "exact", n };
  }
  const variance = (n * (n + 1) * (2 * n + 1)) / 24 - tieSum(mags) / 48;
  return { statistic: plus / 2, p: normalP(Math.abs(plus / 2 - (n * (n + 1)) / 4), variance), method: "normal", n };
}
