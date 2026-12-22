/**
 * Worst-case expected loss over a 1-Wasserstein ball around an empirical sample (Mohajerin Esfahani & Kuhn), for a
 * piecewise-linear loss on a bounded interval. Both the dual infimum and the worst distribution are computed exactly.
 */
import { neumaierSum } from "@/quant/level19/stable";
export interface Loss { value: (x: number) => number; kinks: number[]; lo: number; hi: number }
export interface Move { from: number; to: number; mass: number }
export interface Dro { empirical: number; worst: number; primal: number; lambda: number; used: number; scenario: Move[] }

/** Money above `threshold`, for values in [0, cap]. */
export const hinge = (threshold: number, cap: number): Loss => ({ value: (x) => Math.max(0, x - threshold), kinks: [threshold], lo: 0, hi: cap });

export function worstCase(observed: number[], loss: Loss, epsilon: number): Dro {
  const sample = observed.map((x) => Math.min(Math.max(x, loss.lo), loss.hi)); // the loss is only defined on [lo, hi]
  const N = sample.length;
  // Between kinks the inner objective is linear, so its supremum sits on one of these points.
  const points = (x: number) => [x, loss.lo, loss.hi, ...loss.kinks.filter((k) => k > loss.lo && k < loss.hi)];
  const gain = (x: number, v: number) => loss.value(v) - loss.value(x);
  const empirical = neumaierSum(sample.map((x) => loss.value(x))) / N;

  const dual = (l: number) => l * epsilon + neumaierSum(sample.map((x) => Math.max(...points(x).map((v) => loss.value(v) - l * Math.abs(v - x))))) / N;
  // Convex and piecewise linear in lambda: the minimum is at 0 or at a slope where the best point changes.
  const slopes = sample.flatMap((x) => points(x).flatMap((v) => points(x).map((u) => (gain(x, v) - gain(x, u)) / (Math.abs(v - x) - Math.abs(u - x)))));
  let lambda = 0, worst = dual(0);
  for (const l of slopes) if (Number.isFinite(l) && l > 0) { const v = dual(l); if (v < worst) { worst = v; lambda = l; } }

  // Primal: spend the transport budget on the steepest gains first, along each point's concave envelope.
  const legs = sample.flatMap((x, i) => {
    const out: { i: number; from: number; to: number; cost: number; gain: number }[] = [];
    let at = x, cost = 0, g = 0;
    for (;;) {
      const better = points(x).filter((v) => Math.abs(v - x) > cost && gain(x, v) > g)
        .map((v) => ({ v, slope: (gain(x, v) - g) / (Math.abs(v - x) - cost) }))
        .sort((a, b) => b.slope - a.slope || Math.abs(b.v - x) - Math.abs(a.v - x))[0];
      if (!better) return out;
      const c = Math.abs(better.v - x), v = gain(x, better.v);
      out.push({ i, from: at, to: better.v, cost: c - cost, gain: v - g });
      at = better.v; cost = c; g = v;
    }
  }).sort((a, b) => b.gain / b.cost - a.gain / a.cost);

  let budget = epsilon * N, primal = empirical;
  const moved = new Map<number, Move[]>();
  for (const leg of legs) {
    if (budget <= 0) break;
    const part = Math.min(1, budget / leg.cost);
    budget -= part * leg.cost; primal += (part * leg.gain) / N;
    const x = sample[leg.i], list = moved.get(leg.i) ?? [];
    const prev = list.pop();
    if (prev && part < 1) list.push({ ...prev, mass: prev.mass * (1 - part) });
    list.push({ from: x, to: leg.to, mass: part / N });
    moved.set(leg.i, list);
  }
  return { empirical, worst, primal, lambda, used: epsilon - budget / N, scenario: [...moved.values()].flat().filter((m) => m.mass > 0) };
}
