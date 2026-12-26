/**
 * A dispute as a finite-horizon Markov decision process, one decision a week, solved backwards (Snell envelope).
 * Every probability and cost is an ASSUMPTION the person can change, not a measured rate. The policy is optimal for the model only.
 */
import { neumaierSum } from "@/quant/level19/stable";
export type Action = "Wait" | "Counter" | "Escalate" | "Settle";
export const LEVELS = [0, 0.25, 0.5, 0.75, 1];

export interface Model {
  claim: number;
  /** Index into LEVELS: how much of the claim the vendor currently offers. */
  offer: number;
  weeks: number;
  /** Days since the dispute was sent. An external body is only an option from `adrFromDay`. */
  daysSent: number;
  adrFromDay: number;
  waitUp: number; counterUp: number; counterDown: number;
  counterCost: number; escalateCost: number; winProb: number;
  /** Risk aversion for a certainty equivalent (0 = plain expected value). In units of 1/claim. */
  risk: number;
}

export const ASSUMED: Omit<Model, "claim" | "offer" | "weeks" | "daysSent"> = { adrFromDay: 28, waitUp: 0.1, counterUp: 0.3, counterDown: 0.05, counterCost: 3, escalateCost: 25, winProb: 0.55, risk: 0.5 };

export type Outcome = [probability: number, value: number];
export function certaintyEquivalent(outcomes: Outcome[], rho: number): number {
  if (rho <= 0) return neumaierSum(outcomes.map(([p, v]) => p * v));
  const lo = Math.min(...outcomes.map(([, v]) => v));
  return lo - Math.log(outcomes.reduce((s, [p, v]) => s + p * Math.exp(-rho * (v - lo)), 0)) / rho;
}

/** Value of each action available at week k with the offer at `level`, given next week's values. */
export function actionValues(m: Model, k: number, level: number, next: number[]): Partial<Record<Action, number>> {
  const rho = m.claim > 0 ? m.risk / m.claim : 0;
  const up = Math.min(LEVELS.length - 1, level + 1), down = Math.max(0, level - 1);
  const out: Partial<Record<Action, number>> = {};
  if (level > 0) out.Settle = m.claim * LEVELS[level];
  if (m.daysSent + 7 * k >= m.adrFromDay) out.Escalate = certaintyEquivalent([[m.winProb, m.claim - m.escalateCost], [1 - m.winProb, -m.escalateCost]], rho);
  out.Wait = certaintyEquivalent([[m.waitUp, next[up]], [1 - m.waitUp, next[level]]], rho);
  out.Counter = certaintyEquivalent([[m.counterUp, next[up]], [m.counterDown, next[down]], [1 - m.counterUp - m.counterDown, next[level]]], rho) - m.counterCost;
  return out;
}

export interface Solution { value: number[][]; policy: Action[][]; now: Action; worth: number; values: Partial<Record<Action, number>> }

const ORDER: Action[] = ["Settle", "Wait", "Counter", "Escalate"]; // ties go to the earlier, simpler one

export function solve(m: Model): Solution {
  const T = Math.max(1, Math.min(104, Math.round(m.weeks)));
  const value: number[][] = Array.from({ length: T + 1 }, () => []), policy: Action[][] = Array.from({ length: T }, () => []);
  value[T] = LEVELS.map((f) => f * m.claim); // at the deadline only the standing offer is left
  let first: Partial<Record<Action, number>> = {};
  for (let k = T - 1; k >= 0; k--) for (let l = 0; l < LEVELS.length; l++) {
    const q = actionValues(m, k, l, value[k + 1]);
    const best = ORDER.filter((a) => q[a] !== undefined).reduce((x, y) => (q[y]! > q[x]! + 1e-9 ? y : x));
    value[k][l] = q[best]!; policy[k][l] = best;
    if (k === 0 && l === m.offer) first = q;
  }
  return { value, policy, now: policy[0][m.offer], worth: value[0][m.offer], values: first };
}

const DAY = 86_400_000;
export const daysUntil = (from: string, to: string) => Math.floor((Date.parse(to) - Date.parse(from)) / DAY);
/** SEPA Core direct debit: an authorised collection can be refunded within 8 weeks of the debit date. */
export const sepaRefundBy = (debitDate: string) => new Date(Date.parse(debitDate) + 56 * DAY).toISOString().slice(0, 10);

export interface Horizon { weeks: number; source: string; expired: boolean }
/** The earliest date the person gave wins. With none, an 8-week planning horizon is assumed and labelled as such. */
export function horizonFrom(today: string, dates: { date: string; source: string }[]): Horizon {
  const first = dates.filter((d) => Number.isFinite(Date.parse(d.date))).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!first) return { weeks: 8, source: "assumed 8-week planning horizon (no deadline entered)", expired: false };
  const days = daysUntil(today, first.date);
  return { weeks: Math.max(1, Math.ceil(days / 7)), source: `${first.source}, ${first.date}`, expired: days < 0 };
}

export interface Plan { verdict: "act" | "wait" | "write off"; action: Action | null; on: string | null; lastDay: string | null }
/**
 * The solved policy turned into a date: the first week it stops waiting if the offer does not move. A claim worth no more than
 * your own time is written off. `lastDay` is the earliest real deadline, if one was given.
 */
export function disputePlan(s: Solution, m: Model, today: string, lastDay: string | null, timeCost = 0): Plan {
  if (s.worth <= timeCost) return { verdict: "write off", action: null, on: null, lastDay };
  const week = s.policy.findIndex((row) => row[m.offer] !== "Wait");
  if (week < 0) return { verdict: "wait", action: null, on: null, lastDay };
  const on = new Date(Date.parse(today) + week * 7 * DAY).toISOString().slice(0, 10);
  return { verdict: "act", action: s.policy[week][m.offer], on: lastDay && on > lastDay ? lastDay : on, lastDay };
}
