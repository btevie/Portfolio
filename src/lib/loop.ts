import { D, Decimal } from "./audit/money";
import { daysBetween, parseISO } from "./audit/normalize";
import { isSimulated } from "./evidence";
import { caseFigures } from "./recovery";
import type { AuditFinding, Currency, FindingDecision, Invoice, RecoveryRecord } from "./types";

/** Money the vendor holds: claimed or promised on a bill already paid in full, or promised on a case with no bill. Nothing on an unpaid bill is money held. */
export function pendingWithVendor(records: RecoveryRecord[], invoices: Invoice[], currency: Currency): Decimal {
  const paid = new Set(invoices.filter((i) => i.paymentStatus === "paid").map((i) => i.id));
  return records
    .filter((r) => r.currency === currency && r.status !== "dismissed" && r.status !== "recovered")
    .filter((r) => (r.invoiceId === undefined ? r.status === "credit_issued" : paid.has(r.invoiceId)))
    .reduce((t, r) => t.plus(caseFigures(r).outstanding), D(0));
}

export const LOOP_STAGES = ["Flagged", "Dispute Sent", "Recovered"] as const;

/** Where a finding or case stands: 0 flagged, 1 sent, 2 recovered. null = closed without money to chase. A promise is not recovery. */
export function loopStage(record: RecoveryRecord | undefined, decision: FindingDecision = "open"): 0 | 1 | 2 | null {
  if (record?.status === "recovered") return 2;
  if (record?.status === "dismissed" || decision === "dismissed" || decision === "resolved") return null;
  return !record || record.status === "flagged" ? 0 : 1;
}

/** Charges that come back with the next bill if nobody objects. One-off mistakes (sums, duplicates) are never multiplied. */
const REPEATING = new Set<AuditFinding["ruleId"]>(["price_history", "unexpected_fee", "contract_rate"]);

/** Twelve times the amount at stake, only when this vendor's own bill dates show a monthly rhythm (3+ bills). Otherwise null: no guessing. */
export function annualImpact(f: AuditFinding, inv: Invoice, invoices: Invoice[]): Decimal | null {
  if (f.informational || !REPEATING.has(f.ruleId) || !D(f.amountAtRisk).gt(0)) return null;
  const days = [...new Set(invoices.filter((i) => i.vendorId === inv.vendorId && i.currency === inv.currency && !i.isCredit && !isSimulated(i)).map((i) => i.date))]
    .map((d) => parseISO(d)).filter((d): d is number => d !== null).sort((a, b) => a - b);
  if (days.length < 3) return null;
  const gaps = days.slice(1).map((d, n) => daysBetween(days[n], d)).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  return median >= 25 && median <= 35 ? D(f.amountAtRisk).times(12) : null;
}
