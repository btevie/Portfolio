/** A one-dimensional Kalman filter (local level model) over a unit price, to tell a real step from ordinary noise. */
import { median } from "../extreme/core";

export interface KalmanRead { expected: number; observed: number; z: number; stepPct: number; flagged: boolean }

export function kalmanStep(prices: number[]): KalmanRead | null {
  if (prices.length < 5) return null;
  const past = prices.slice(0, -1), observed = prices[prices.length - 1];
  const moves = past.slice(1).map((v, i) => Math.abs(v - past[i]));
  // Measurement noise from the typical bill-to-bill move, with a floor of 0.5% so a flat price is not infinitely precise.
  const sigma = Math.max((1.4826 * median(moves)) / Math.SQRT2, Math.abs(median(past)) * 0.005, 1e-9);
  const r = sigma ** 2, q = r * 0.1;
  let x = past[0], p = r;
  for (const z of past.slice(1)) { p += q; const k = p / (p + r); x += k * (z - x); p *= 1 - k; }
  const z = (observed - x) / Math.sqrt(p + q + r), stepPct = x ? ((observed - x) / x) * 100 : 0;
  return { expected: x, observed, z, stepPct, flagged: z > 3 && stepPct > 1 };
}
