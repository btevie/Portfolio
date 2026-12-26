/**
 * Which "needs review" item is worth looking at first. Two things make a look valuable: how much it narrows the gap between what you
 * can defend and what you might claim, and how much money rides on not knowing whether it is real. Exact minor units.
 */
import { dedupedAmountAtRisk } from "../audit/engine";
import { toMinor } from "../engine/minor";
import type { AuditFinding, Invoice } from "../types";
import { chanceReal, type Reliability } from "./reliability";

export interface Voi {
  /** How much the upper dispute figure depends on this item, minor units. Overlapping findings depend on it less than their size. */
  width: bigint;
  /** min(p, 1 − p) × the amount: what deciding blind would get wrong on average, minor units. */
  stake: bigint;
  score: bigint;
}

export function voiOf(inv: Invoice, open: readonly AuditFinding[], card: readonly AuditFinding[], reliability: Reliability): Voi {
  const total = (list: readonly AuditFinding[]) => toMinor(dedupedAmountAtRisk([...list], [inv]), inv.currency);
  const ids = new Set(card.map((f) => f.id));
  const width = total(open) - total(open.filter((f) => !ids.has(f.id)));
  const lead = card[0];
  const amount = card.reduce((m, f) => { const v = toMinor(f.amountAtRisk, inv.currency); return v > m ? v : m; }, BigInt(0));
  const p = chanceReal(reliability, lead);
  const stake = (amount * BigInt(Math.min(p, 1000 - p))) / BigInt(1000);
  return { width, stake, score: width + stake };
}
