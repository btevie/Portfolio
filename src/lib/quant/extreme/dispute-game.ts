/**
 * A finite-horizon dispute game solved by backward induction. The vendor is either flexible or stubborn; you learn which from
 * each refusal (Bayes), may drop the case at any round, and pay a growing effort cost (fatigue). Offers split the gap between
 * what continuing is worth to you and what it costs the vendor (Nash bargaining, equal weight).
 * Every number in ASSUMPTIONS is a fixed modelling choice, not a measured rate.
 */
export const ASSUMPTIONS = {
  roundDays: 14,
  rounds: 4,
  priorFlexible: 0.6,
  /** Chance per round that a vendor in the right-hand column concedes in full, before scaling by the strength of your case. */
  concede: { informal: { flexible: 0.55, stubborn: 0.08 }, formal: { flexible: 0.75, stubborn: 0.3 } },
  effortCents: { informal: 400, formal: 1500 },
  vendorCostCents: { informal: 1000, formal: 4000 },
  fatigue: 0.35,
  discountPerRoundBps: 100,
  /** Chance an agreed refund on an already paid bill actually arrives. */
  collectPaidBps: 9000,
  /** Chance of a late charge if you hold back the disputed amount, and its size relative to that amount. */
  lateRiskBps: 1500, lateFeeBps: 800,
  winProb: { high: 0.8, medium: 0.6, low: 0.4 },
  /** Evidence strength after a statement that confirms, or contradicts, the claim. */
  confirmedProb: 0.95, refutedProb: 0.1,
} as const;

export interface DisputeInput { claimCents: number; winProb: number; paid: boolean; awaitingStatement?: boolean }
export type Mode = "informal" | "formal";
export interface Path { netCents: number; /** Cumulative chance the vendor has conceded or settled by the end of each round. */ curve: number[]; offersCents: number[] }

function solve(i: DisputeInput, plan: Mode[]): Path {
  const A = ASSUMPTIONS, T = plan.length, p = Math.min(1, Math.max(0, i.winProb));
  const collect = i.paid ? A.collectPaidBps / 10_000 : 1;
  const hazard = (m: Mode, flex: number) => p * (flex * A.concede[m].flexible + (1 - flex) * A.concede[m].stubborn);
  const beliefs: number[] = [];
  let b: number = A.priorFlexible;
  for (const m of plan) {
    beliefs.push(b);
    const f = 1 - p * A.concede[m].flexible, s = 1 - p * A.concede[m].stubborn, den = b * f + (1 - b) * s;
    b = den > 0 ? (b * f) / den : b;
  }
  const value: number[] = new Array(T + 1).fill(0), offers: number[] = new Array(T).fill(0), accept: number[] = new Array(T).fill(0);
  const disc = 1 - A.discountPerRoundBps / 10_000;
  let vendorLoss = 0;
  for (let t = T - 1; t >= 0; t--) {
    const m = plan[t], h = hazard(m, beliefs[t]);
    const cost = A.effortCents[m] * (1 + A.fatigue * t);
    const next = value[t + 1] * disc;
    // On refusal the vendor may buy peace: any offer between your continuation value and their continuation cost suits both.
    const ceiling = Math.min(i.claimCents * collect, vendorLoss + A.vendorCostCents[m]);
    const offer = ceiling >= next && ceiling > 0 ? (next + ceiling) / 2 : 0;
    const settle = offer > next ? beliefs[t] * p : 0;
    const go = -cost + h * i.claimCents * collect + (1 - h) * (settle * offer + (1 - settle) * next);
    value[t] = Math.max(0, go);
    offers[t] = go > 0 ? Math.round(offer) : 0;
    accept[t] = go > 0 ? h + (1 - h) * settle : 0;
    vendorLoss = h * i.claimCents + (1 - h) * vendorLoss * disc;
  }
  let alive = 1;
  const curve = accept.map((a) => { alive *= 1 - a; return 1 - alive; });
  const late = !i.paid && value[0] > 0 ? (i.claimCents * A.lateRiskBps * A.lateFeeBps * (1 - p)) / 1e8 : 0;
  return { netCents: Math.max(0, Math.round(value[0] - late)), curve, offersCents: offers };
}

export type StrategyId = "immediate" | "wait" | "formal";
export interface Strategy extends Path { id: StrategyId; label: string }
export interface DisputePlan {
  strategies: Strategy[];
  best: StrategyId | "none";
  /** Rounds of friendly follow-up before switching to a formal notice that maximise the expected net; null = never switch. */
  escalateAfterDays: number | null;
  escalatedNetCents: number;
}

export function disputeStrategy(input: DisputeInput): DisputePlan {
  const A = ASSUMPTIONS;
  const i = { ...input, claimCents: Math.max(0, Math.round(input.claimCents)) };
  const informal: Mode[] = Array(A.rounds).fill("informal");
  const switchAt = (k: number): Mode[] => informal.map((_, t) => (t >= k ? "formal" : "informal"));
  const immediate = solve(i, informal), formal = solve(i, switchAt(0));
  // Waiting costs one round of time; if a statement is due it also tells you whether the claim holds, so you only pursue it when worth it.
  const disc = 1 - A.discountPerRoundBps / 10_000;
  let wait: Path;
  if (i.awaitingStatement) {
    const q = Math.min(1, Math.max(0, (i.winProb - A.refutedProb) / (A.confirmedProb - A.refutedProb)));
    const yes = solve({ ...i, winProb: A.confirmedProb }, informal), no = solve({ ...i, winProb: A.refutedProb }, informal);
    wait = { netCents: Math.round(disc * (q * yes.netCents + (1 - q) * no.netCents)), curve: yes.curve.map((v, t) => q * v + (1 - q) * no.curve[t]), offersCents: yes.offersCents };
  } else wait = { ...immediate, netCents: Math.round(disc * immediate.netCents), curve: [0, ...immediate.curve.slice(0, -1)] };
  const strategies: Strategy[] = [
    { id: "immediate", label: "Immediate dispute", ...immediate },
    { id: "wait", label: i.awaitingStatement ? "Wait for the insurer statement" : "Wait for settlement", ...wait },
    { id: "formal", label: "Escalate formal notice", ...formal },
  ];
  const top = strategies.reduce((a, b) => (b.netCents > a.netCents ? b : a));
  let escalateAfterDays: number | null = null, escalatedNetCents = immediate.netCents;
  for (let k = 0; k < A.rounds; k++) { const v = solve(i, switchAt(k)).netCents; if (v > escalatedNetCents) { escalatedNetCents = v; escalateAfterDays = k * A.roundDays; } }
  return { strategies, best: top.netCents > 0 ? top.id : "none", escalateAfterDays, escalatedNetCents };
}
