/**
 * Adaptive conformal inference (Gibbs & Candès) with one miscoverage level per billing regime, and an online Markov filter
 * that opens a new regime when a value fits none of the known ones. Everything at step t uses only values before t.
 */
export interface Options { alpha?: number; gamma?: number; stay?: number; floor?: number; novelty?: number }
export interface Interval { lo: number; hi: number; regime: number }
export interface ConformalStep extends Interval { y: number; miss: boolean; alphaAfter: number }
export interface Conformal { steps: ConformalStep[]; next: Interval; posterior: number[]; alphas: number[] }

interface Regime { n: number; mean: number; m2: number; alpha: number; scores: number[] }

const density = (x: number, mu: number, sd: number) => Math.exp(-0.5 * ((x - mu) / sd) ** 2) / (sd * Math.sqrt(2 * Math.PI));
const sdOf = (r: Regime, floor: number) => Math.max(floor, r.n > 1 ? Math.sqrt(r.m2 / (r.n - 1)) : 0);

/** The conformal quantile. alpha <= 0 or too few scores gives an unbounded interval; alpha >= 1 an empty one. */
export function radius(scores: number[], alpha: number): number {
  if (alpha >= 1) return -Infinity;
  const rank = Math.ceil((1 - alpha) * (scores.length + 1));
  return alpha <= 0 || rank > scores.length ? Infinity : [...scores].sort((a, b) => a - b)[Math.max(0, rank - 1)];
}

export function switchingConformal(values: number[], { alpha = 0.2, gamma = 0.05, stay = 0.95, floor = 0.02, novelty = 0.25 }: Options = {}): Conformal {
  const regimes: Regime[] = [];
  const pooled: number[] = [];
  let posterior: number[] = [];
  const spread = (p: number[]) => p.map((v) => (p.length === 1 ? v : stay * v + ((1 - stay) * (1 - v)) / (p.length - 1)));
  const predict = (): Interval => {
    if (!regimes.length) return { lo: -Infinity, hi: Infinity, regime: 0 };
    const prior = spread(posterior), z = prior.indexOf(Math.max(...prior)), r = regimes[z];
    // A young regime borrows the residuals of all regimes until it has its own.
    const q = radius(r.scores.length >= 5 ? r.scores : pooled, r.alpha);
    return { lo: r.mean - q, hi: r.mean + q, regime: z };
  };
  const learn = (r: Regime, y: number) => { r.n++; const d = y - r.mean; r.mean += d / r.n; r.m2 += d * (y - r.mean); };
  const steps = values.map((y): ConformalStep => {
    const next = predict();
    if (!regimes.length) {
      regimes.push({ n: 1, mean: y, m2: 0, alpha, scores: [] }); posterior = [1];
      return { ...next, y, miss: false, alphaAfter: alpha };
    }
    const r = regimes[next.regime], miss = !(y >= next.lo - 1e-12 && y <= next.hi + 1e-12);
    r.alpha += gamma * (alpha - (miss ? 1 : 0));
    const joint = spread(posterior).map((p, k) => p * density(y, regimes[k].mean, sdOf(regimes[k], floor)));
    const fresh = (1 - stay) * novelty;
    if (fresh > Math.max(...joint)) {
      regimes.push({ n: 1, mean: y, m2: 0, alpha, scores: [] });
      posterior = regimes.map((_, k) => (k === regimes.length - 1 ? 1 : 0));
    } else {
      const total = joint.reduce((s, v) => s + v, 0);
      posterior = total > 0 && Number.isFinite(total) ? joint.map((v) => v / total) : spread(posterior); // every density underflowed: keep the prior rather than divide by zero
      const z = posterior.indexOf(Math.max(...posterior)), score = Math.abs(y - regimes[z].mean);
      regimes[z].scores.push(score); pooled.push(score);
      learn(regimes[z], y);
    }
    return { ...next, y, miss, alphaAfter: r.alpha };
  });
  return { steps, next: predict(), posterior, alphas: regimes.map((r) => r.alpha) };
}
