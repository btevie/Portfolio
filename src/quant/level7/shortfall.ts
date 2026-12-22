import { assertCents, median, rng, roundCents, seedOf } from "../levels58/core";

export interface Risk { var: number; es: number }

/**
 * Empirical Value-at-Risk and Expected Shortfall of losses in cents. VaR_q is the smallest loss with at least q of the outcomes at
 * or below it; ES_q is the mean of the worst (1−q) share, counting the boundary outcome fractionally (Acerbi–Tasche).
 */
export function varEs(losses: readonly number[], q: number): Risk | null {
  assertCents(losses);
  const n = losses.length;
  if (!n || !(q > 0 && q < 1)) return null;
  const x = [...losses].sort((a, b) => a - b), mass = n * (1 - q), whole = Math.floor(mass + 1e-9), part = Math.max(0, mass - whole);
  let sum = 0;
  for (let i = 0; i < whole; i++) sum += x[n - 1 - i];
  if (part > 1e-9) sum += part * x[n - 1 - whole];
  return { var: x[Math.max(0, Math.ceil(q * n - 1e-9) - 1)], es: roundCents(sum / mass) };
}

export interface Obligation { name: string; history: number[] }
export interface BillShock {
  vendors: number; sims: number;
  /** The sum of each vendor's median bill. */
  usual: number;
  /** Extra above usual for one round of bills, vendors drawn independently. */
  at95: Risk; at99: Risk;
  /** Σ of each vendor's own ES. Expected Shortfall is subadditive, so this is the all-spike-together ceiling. */
  together95: number; together99: number;
}

/**
 * One round of every recurring bill, simulated: each vendor's shock is drawn from its own past bills minus its median, then summed.
 * Independent draws understate the risk when vendors rise together (energy, indexation), which is why the ceiling is reported too.
 */
export function billShock(obligations: readonly Obligation[], opts: { sims?: number; seed?: string } = {}): BillShock | null {
  const { sims = 10000, seed = "overbill-shock" } = opts;
  const list = obligations.filter((o) => o.history.length >= 3).sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) return null;
  const shocks = list.map((o) => { assertCents(o.history); const m = roundCents(median(o.history)); return { m, d: o.history.map((v) => v - m).sort((a, b) => a - b) }; });
  const r = rng(seedOf(seed)), losses = Array.from({ length: sims }, () => shocks.reduce((s, v) => s + v.d[Math.floor(r() * v.d.length)], 0));
  const ceiling = (q: number) => shocks.reduce((s, v) => s + varEs(v.d, q)!.es, 0);
  return { vendors: list.length, sims, usual: shocks.reduce((s, v) => s + v.m, 0), at95: varEs(losses, 0.95)!, at99: varEs(losses, 0.99)!, together95: ceiling(0.95), together99: ceiling(0.99) };
}
