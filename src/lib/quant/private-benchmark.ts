/**
 * Local differential privacy for a yes/no answer ("did a check flag this vendor?") by randomised response: the true bit is sent
 * with probability e^ε / (1 + e^ε), otherwise flipped, before it leaves the device. NOT WIRED to any upload or server.
 * Send one bit per person per vendor: several bits about the same vendor add their ε together.
 */
export const MIN_COHORT = 100;
const truth = (epsilon: number) => Math.exp(epsilon) / (1 + Math.exp(epsilon));

function secureUnit(): number { const b = new Uint32Array(1); crypto.getRandomValues(b); return b[0] / 2 ** 32; }

export function randomise(flagged: boolean, epsilon: number, random: () => number = secureUnit): boolean {
  if (!(epsilon > 0)) throw new Error("epsilon must be above zero");
  return random() < truth(epsilon) ? flagged : !flagged;
}

/** Unbiased rate of people with a flag, with a 95% interval. Null below the minimum cohort. */
export function estimateRate(reports: boolean[], epsilon: number): { rate: number; low: number; high: number; n: number } | null {
  const n = reports.length;
  if (n < MIN_COHORT || !(epsilon > 0)) return null;
  const p = truth(epsilon), f = reports.filter(Boolean).length / n;
  const raw = (f - (1 - p)) / (2 * p - 1), half = (1.96 * Math.sqrt((f * (1 - f)) / n)) / (2 * p - 1);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return { rate: clamp(raw), low: clamp(raw - half), high: clamp(raw + half), n };
}
