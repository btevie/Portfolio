/** Marked Hawkes process with an exponential kernel, fitted by EM. λ(t) = μ + Σ_{tᵢ<t} α κᵢ β e^(−β(t−tᵢ)), marks scaled to mean 1 so η = α. */
import { neumaierSum } from "@/quant/level19/stable";
export interface Event { t: number; mark?: number }
export interface Hawkes { mu: number; alpha: number; beta: number; eta: number; multiplier: number; logLik: number; halfLife: number; iterations: number; events: number }
export const MAX_ETA = 0.95;

const prepare = (events: Event[]) => {
  const sorted = [...events].sort((a, b) => a.t - b.t);
  const mean = neumaierSum(sorted.map((e) => e.mark ?? 1)) / (sorted.length || 1) || 1;
  return sorted.map((e) => ({ t: e.t, k: (e.mark ?? 1) / mean }));
};

export function intensity(t: number, events: Event[], p: { mu: number; alpha: number; beta: number }): number {
  return prepare(events).reduce((s, e) => (e.t < t ? s + p.alpha * e.k * p.beta * Math.exp(-p.beta * (t - e.t)) : s), p.mu);
}

export function logLikelihood(events: Event[], end: number, p: { mu: number; alpha: number; beta: number }): number {
  const ev = prepare(events);
  let sum = 0, integral = p.mu * end;
  for (const e of ev) {
    sum += Math.log(ev.reduce((s, o) => (o.t < e.t ? s + p.alpha * o.k * p.beta * Math.exp(-p.beta * (e.t - o.t)) : s), p.mu));
    integral += p.alpha * e.k * (1 - Math.exp(-p.beta * (end - e.t)));
  }
  return sum - integral;
}

/** Times are days from the start of observation; `end` closes the window. Needs 5 events at 3 or more different times. */
export function fitHawkes(events: Event[], end: number, { maxIter = 300 } = {}): Hawkes | null {
  const ev = prepare(events), n = ev.length;
  if (n < 5 || new Set(ev.map((e) => e.t)).size < 3 || !(end > 0) || ev[n - 1].t > end) return null;
  let mu = n / end / 2, alpha = 0.5, beta = 1 / 30, it = 0;
  while (it < maxIter) {
    it++;
    let background = 0, children = 0, lag = 0;
    for (let j = 0; j < n; j++) {
      const w: [number, number][] = [];
      let total = mu;
      for (let i = 0; i < j; i++) {
        const dt = ev[j].t - ev[i].t;
        if (!(dt > 0)) continue;
        const v = alpha * ev[i].k * beta * Math.exp(-beta * dt);
        w.push([v, dt]); total += v;
      }
      background += mu / total;
      for (const [v, dt] of w) { children += v / total; lag += (v / total) * dt; }
    }
    let exposure = 0, tail = 0;
    for (const e of ev) { const left = end - e.t, d = Math.exp(-beta * left); exposure += e.k * (1 - d); tail += e.k * left * d; }
    const next = { mu: Math.max(1e-9, background / end), alpha: Math.min(MAX_ETA, exposure > 0 ? children / exposure : 0), beta: Math.min(1, Math.max(1 / 365, children > 1e-12 ? children / (lag + alpha * tail) : beta)) };
    const moved = Math.abs(next.mu - mu) / mu + Math.abs(next.alpha - alpha) + Math.abs(next.beta - beta) / beta;
    ({ mu, alpha, beta } = next);
    if (moved < 1e-8) break;
  }
  return { mu, alpha, beta, eta: alpha, multiplier: 1 / (1 - alpha), logLik: logLikelihood(events, end, { mu, alpha, beta }), halfLife: Math.LN2 / beta, iterations: it, events: n };
}
