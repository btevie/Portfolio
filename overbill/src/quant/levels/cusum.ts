/**
 * Level 9: tabular CUSUM. Small rises that each look normal add up until they cross a limit. Each bill's score is capped,
 * so one odd bill can never raise the alarm on its own; that is the job of the outlier checks.
 */
import { assertCents, diffSigma, madSigma, median, sum } from "./cents";

export const CUSUM = { slack: 0.5, limit: 4, cap: 3 };

export interface Creep {
  baseline: number; sigma: number; up: number[]; down: number[];
  alarm: null | { direction: "up" | "down"; /** First bill of the run, and the bill that crossed the limit. */ start: number; at: number; /** Sum of (bill − baseline) from `start` to the latest bill. */ excessCents: number };
}

export function cusum(cents: number[]): Creep | null {
  assertCents(cents);
  if (cents.length < 6) return null;
  const train = cents.slice(0, Math.max(4, Math.min(6, Math.floor(cents.length / 3))));
  const baseline = Math.round(median(train));
  const sigma = Math.max(madSigma(train), diffSigma(cents), 0.01 * Math.abs(baseline), 1);
  const up: number[] = [], down: number[] = [];
  let hi = 0, lo = 0, hiStart = 0, loStart = 0, found: { direction: "up" | "down"; start: number; at: number } | null = null;
  cents.forEach((y, i) => {
    const z = Math.max(-CUSUM.cap, Math.min(CUSUM.cap, (y - baseline) / sigma));
    if (hi === 0) hiStart = i;
    if (lo === 0) loStart = i;
    hi = Math.max(0, hi + z - CUSUM.slack);
    lo = Math.max(0, lo - z - CUSUM.slack);
    up.push(hi); down.push(lo);
    // An alarm stands only while its run is still going: a sum back at zero means the bills returned to normal.
    if (found && (found.direction === "up" ? hi : lo) === 0) found = null;
    if (!found && hi > CUSUM.limit) found = { direction: "up", start: hiStart, at: i };
    if (!found && lo > CUSUM.limit) found = { direction: "down", start: loStart, at: i };
  });
  const f = found as { direction: "up" | "down"; start: number; at: number } | null;
  return { baseline, sigma, up, down, alarm: f && { ...f, excessCents: sum(cents.slice(f.start).map((y) => y - baseline)) } };
}
