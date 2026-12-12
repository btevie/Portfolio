/**
 * How much a finding should count when ranking, beyond amount × confidence: how big it is next to the bill (materiality) and how fresh the bill is (recency).
 * Integer permille and integer day counts only, so the same inputs always rank the same way. A payee-account change and other severe catches are never down-weighted:
 * a small, old but dangerous finding still goes first.
 */
import { D } from "../audit/money";
import { parseISO, DAY } from "../audit/normalize";
import type { AuditFinding, Invoice } from "../types";
import { isSevereCatch } from "../catch-kinds";

/** Age of the bill in whole days → permille. Step bands, not a curve, so the reason can be said in a sentence. */
export const RECENCY_BANDS: readonly (readonly [maxDays: number, permille: number])[] = [[30, 1000], [90, 900], [180, 750], [365, 550], [730, 350]];
export const RECENCY_FLOOR = 200;
/** Share of the bill's total (permille) → weight permille. */
export const MATERIALITY_BANDS: readonly (readonly [minShare: number, permille: number])[] = [[100, 1000], [25, 850], [5, 650], [1, 450]];
export const MATERIALITY_FLOOR = 300;

export function ageDays(invoiceDate: string, today: string): number | null {
  const a = parseISO(invoiceDate), b = parseISO(today);
  return a === null || b === null ? null : Math.max(0, Math.round((b - a) / DAY));
}
export function recencyPermille(invoiceDate: string, today: string): number {
  const d = ageDays(invoiceDate, today);
  if (d === null) return 800; // an unreadable date is neither fresh nor stale
  return RECENCY_BANDS.find(([max]) => d <= max)?.[1] ?? RECENCY_FLOOR;
}
/** The amount at stake as a share of the bill's total, in permille, rounded down. Null when either is not above zero. */
export function sharePermille(amountAtRisk: string, total: string): number | null {
  const a = D(amountAtRisk || "0").abs(), t = D(total || "0").abs();
  if (!a.gt(0) || !t.gt(0)) return null;
  return a.times(1000).div(t).floor().toNumber();
}
export function materialityPermille(amountAtRisk: string, total: string): number {
  const s = sharePermille(amountAtRisk, total);
  if (s === null) return 800;
  return MATERIALITY_BANDS.find(([min]) => s >= min)?.[1] ?? MATERIALITY_FLOOR;
}

export interface Weight { permille: number; recency: number; materiality: number; why: string }
/** 1000 = full weight. */
export function findingWeight(f: Pick<AuditFinding, "id" | "ruleId" | "severity" | "classification" | "amountAtRisk">, inv: Pick<Invoice, "date" | "total">, today: string): Weight {
  if (isSevereCatch(f)) return { permille: 1000, recency: 1000, materiality: 1000, why: "A severe catch always counts in full." };
  const recency = recencyPermille(inv.date, today), materiality = materialityPermille(f.amountAtRisk, inv.total);
  const permille = Math.max(1, Math.floor((recency * materiality) / 1000));
  const d = ageDays(inv.date, today), s = sharePermille(f.amountAtRisk, inv.total);
  return { permille, recency, materiality, why: `${d === null ? "Bill date unclear" : `Bill is ${d} day${d === 1 ? "" : "s"} old`}; ${s === null ? "no amount at stake" : `${(s / 10).toFixed(1)}% of the bill`}.` };
}
