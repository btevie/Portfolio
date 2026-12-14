/** Finite-horizon Hamilton–Jacobi–Bellman recursion (the discrete Bellman form) for when to hold, dispute, settle or escalate. All money is cents; probabilities are assumptions, not measured odds. */

export type Action = "Hold" | "Dispute" | "Settle" | "Escalate";
export const ACTIONS: Action[] = ["Hold", "Dispute", "Settle", "Escalate"];
export type Coop = 0 | 1 | 2;
export const COOP_NAMES = ["uncooperative", "neutral", "cooperative"] as const;

export interface Params {
  /** Cents claimed; the pending amount is `level` quarters of it. */
  claimCents: number;
  /** Weekly time steps in the whole window; the clock t runs 0..weeks and anything unresolved at `weeks` is lost. */
  weeks: number;
  gamma: number;
  /** Late-fee rate per week on the pending amount, paid by you while it stays open. */
  penaltyRate: number;
  disputeCostCents: number;
  escalateCostCents: number;
  /** Weeks an escalation takes to pay out; it cannot start with fewer weeks left. */
  escalateWeeks: number;
  winProb: number;
  /** Share of the pending amount accepted in a settlement, by cooperation. */
  settleShare: [number, number, number];
  /** Chance the vendor gives one quarter back during a dispute round, by cooperation. */
  concede: [number, number, number];
  /** Chance the vendor gives one quarter back unprompted while you wait. */
  voluntary: [number, number, number];
  /** Chance cooperation worsens while you wait, and after an unanswered dispute; chance it improves after a concession. */
  worsen: number; improve: number;
}
export const LEVELS = 4;
export const ASSUMED: Omit<Params, "claimCents" | "weeks"> = {
  gamma: 0.99, penaltyRate: 0.005, disputeCostCents: 500, escalateCostCents: 2500, escalateWeeks: 3, winProb: 0.55,
  settleShare: [0.45, 0.65, 0.85], concede: [0.15, 0.35, 0.6], voluntary: [0, 0.03, 0.12], worsen: 0.15, improve: 0.2,
};

export interface State { week: number; level: number; coop: Coop }
export type Q = Record<Action, number | null>;
export interface Solution {
  /** V[t][level][coop], t = 0..weeks. */
  V: number[][][]; policy: Action[][][];
  action: Action; value: number; q: Q;
}

const shift = (c: Coop, d: number): Coop => Math.max(0, Math.min(2, c + d)) as Coop;

/** Q-values of the four actions at one state, given the next-week value table (null when the action is not allowed). */
export function actionValues(p: Params, t: number, level: number, c: Coop, next: number[][]): Q {
  const u = p.claimCents / LEVELS, g = p.gamma, pending = level * u;
  if (level === 0) return { Hold: 0, Dispute: null, Settle: 0, Escalate: null };
  // Unanswered, the vendor may cool: cooperation drops one step with probability `worsen`.
  const stay = g * ((1 - p.worsen) * next[level][c] + p.worsen * next[level][shift(c, -1)]);
  // A quarter given back is paid to you at once and moves the pending level down.
  const vol = p.voluntary[c], cd = p.concede[c];
  return {
    Hold: -p.penaltyRate * pending + vol * (u + g * next[level - 1][c]) + (1 - vol) * stay,
    Dispute: -p.disputeCostCents + cd * (u + g * (p.improve * next[level - 1][shift(c, 1)] + (1 - p.improve) * next[level - 1][c])) + (1 - cd) * stay,
    Settle: p.settleShare[c] * pending,
    Escalate: t + p.escalateWeeks <= p.weeks ? -p.escalateCostCents + g ** p.escalateWeeks * p.winProb * pending : null,
  };
}

const best = (q: Q): [Action, number] => ACTIONS.reduce<[Action, number]>((b, a) => (q[a] !== null && q[a]! > b[1] + 1e-9 ? [a, q[a]!] : b), ["Hold", q.Hold!]);

/** V_t(s) = max_a { R(s,a) + γ Σ P(s'|s,a) V_{t+1}(s') }, with V_weeks = 0, solved backwards over every state; reads off the policy at `at`. */
export function solve(p: Params, at: State): Solution {
  const W = Math.max(1, Math.round(p.weeks));
  const V: number[][][] = Array.from({ length: W + 1 }, () => Array.from({ length: LEVELS + 1 }, () => [0, 0, 0]));
  const policy: Action[][][] = Array.from({ length: W + 1 }, () => Array.from({ length: LEVELS + 1 }, () => ["Hold", "Hold", "Hold"] as Action[]));
  for (let t = W - 1; t >= 0; t--) for (let l = 0; l <= LEVELS; l++) for (const c of [0, 1, 2] as Coop[]) {
    const [a, v] = best(actionValues({ ...p, weeks: W }, t, l, c, V[t + 1]));
    V[t][l][c] = v; policy[t][l][c] = a;
  }
  const t = Math.min(W - 1, Math.max(0, at.week)), l = Math.min(LEVELS, Math.max(0, at.level));
  const q = actionValues({ ...p, weeks: W }, t, l, at.coop, V[t + 1]), [action, value] = best(q);
  return { V, policy, action, value, q };
}
