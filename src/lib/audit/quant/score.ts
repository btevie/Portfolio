import type { AuditFinding, Confidence, Invoice } from "../../types";
import { D, str2 } from "../money";

/** Fixed starting probabilities, not measured dispute outcomes. */
const BASE: Record<Confidence, number> = { high: 85, medium: 55, low: 25 };
export const confidencePct = (f: Pick<AuditFinding, "confidence" | "classification" | "informational">) =>
  f.informational ? 0 : Math.min(100, BASE[f.confidence] + (f.classification === "LIKELY_ERROR" ? 10 : 0));

/** EV = P(error) × recoverable amount. */
export const expectedRecovery = (f: AuditFinding) => str2(D(f.amountAtRisk).times(confidencePct(f)).div(100));

/** 100 = no bill flagged. Each bill loses up to its worst finding's probability. */
export function hygieneScore(invoices: Pick<Invoice, "id">[], findings: Record<string, AuditFinding[]>): number | null {
  if (!invoices.length) return null;
  const lost = invoices.reduce((a, i) => a + Math.max(0, ...(findings[i.id] ?? []).map(confidencePct)), 0);
  return Math.round(100 - lost / invoices.length);
}

/** Yearly saving if every bill came down by `cutPct` from the median bill. */
export const whatIfSaving = (medianBill: number, billsPerYear: number, cutPct: number) => Math.max(0, medianBill * billsPerYear * (cutPct / 100));

/** What a bill asks beyond what is left of a deductible / out-of-pocket maximum. */
export function capBreach(billed: string, cap: string, alreadyPaid: string): string {
  const left = D(cap).minus(D(alreadyPaid));
  const over = D(billed).minus(left.gt(0) ? left : D(0));
  return str2(over.gt(0) ? over : D(0));
}
