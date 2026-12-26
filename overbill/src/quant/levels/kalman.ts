/**
 * Level 9: a Kalman filter with a level and a drift (local linear trend) over one vendor's bills, one step per bill.
 * Before each bill it predicts an amount and a band; the innovation is how far the bill landed from that prediction.
 */
import { assertCents, diffSigma, madSigma, median } from "./cents";

export interface KalmanStep {
  observed: number; predicted: number; innovation: number;
  /** Innovation over its own predicted standard deviation. */
  z: number; lo: number; hi: number; level: number; drift: number;
}

export function kalman(cents: number[], width = 1.96): KalmanStep[] {
  assertCents(cents);
  if (cents.length < 2) return [];
  // Noise from second differences (a steady trend cancels out), with a floor so a flat history still has a band.
  const d2 = cents.slice(2).map((x, i) => x - 2 * cents[i + 1] + cents[i]);
  const noise = d2.length >= 3 ? madSigma(d2) / Math.sqrt(6) : diffSigma(cents);
  const sigma = Math.max(noise, 0.005 * Math.abs(median(cents)), 1);
  const R = sigma * sigma, qLevel = 0.01 * R, qDrift = 0.0025 * R;
  let level = cents[0], drift = 0, a = R, b = 0, c = R; // state covariance [[a,b],[b,c]]
  return cents.slice(1).map((y) => {
    const predicted = level + drift;
    const pa = a + 2 * b + c + qLevel, pb = b + c, pc = c + qDrift;
    const S = pa + R, innovation = y - predicted, k0 = pa / S, k1 = pb / S, half = width * Math.sqrt(S);
    level = predicted + k0 * innovation;
    drift += k1 * innovation;
    a = (1 - k0) * pa; b = (1 - k0) * pb; c = pc - k1 * pb;
    return {
      observed: y, predicted: Math.round(predicted), innovation: Math.round(innovation), z: innovation / Math.sqrt(S),
      lo: Math.floor(predicted - half), hi: Math.ceil(predicted + half), level: Math.round(level), drift: Math.round(drift),
    };
  });
}
