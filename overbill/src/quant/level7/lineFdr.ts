import { assertCents, benjaminiHochberg, mean, sd, studentTwoSidedP } from "../levels58/core";

export interface LineHistory { label: string; cents: number; history: number[] }
export interface LineTest { label: string; cents: number; usual: number; n: number; t: number; p: number; q: number; flagged: boolean }

/**
 * Each line against its own past: t = (x − x̄) / (s·√(1+1/n)) on n−1 degrees of freedom (the normal prediction interval), with s
 * never below 1% of the usual amount or 1 cent. Then Benjamini–Hochberg over the lines tested: q ≤ α keeps the expected share of
 * false alarms among the flags at α. Lines with under 3 earlier amounts are not tested.
 */
export function testLines(lines: readonly LineHistory[], alpha = 0.1): LineTest[] {
  const tested = lines.filter((l) => l.history.length >= 3).map((l) => {
    assertCents([l.cents, ...l.history]);
    const n = l.history.length, usual = mean(l.history), s = Math.max(sd(l.history), Math.abs(usual) * 0.01, 1);
    const t = (l.cents - usual) / (s * Math.sqrt(1 + 1 / n));
    return { label: l.label, cents: l.cents, usual: Math.round(usual), n, t, p: studentTwoSidedP(t, n - 1) };
  });
  const q = benjaminiHochberg(tested.map((l) => l.p));
  return tested.map((l, i) => ({ ...l, q: q[i], flagged: q[i] <= alpha }));
}
