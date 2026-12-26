/** What a multi-select action would touch, worked out before asking the person to confirm. */
import { safeCsvRow } from "./csv-safe";
import { isSimulated } from "./evidence";
import { caseFigures } from "./recovery";
import { isOpen, paymentStatusAt, type Audits } from "./data/selectors";
import type { AppState, Invoice, RecoveryRecord } from "./types";

/** Bills whose paid/unpaid mark would actually change. Credit notes and simulated reads are never payable. */
export function payableChanges(invoices: Invoice[], ids: Set<string>, to: "paid" | "unpaid"): string[] {
  return invoices.filter((i) => ids.has(i.id) && !i.isCredit && !isSimulated(i) && (i.paymentStatus === "paid") !== (to === "paid")).map((i) => i.id);
}

export function openFindingIds(state: AppState, audits: Audits, ids: Set<string>): string[] {
  return state.invoices.filter((i) => ids.has(i.id)).flatMap((i) => (audits[i.id]?.findings ?? []).filter((f) => !f.informational && isOpen(state, f)).map((f) => f.id));
}

export const canMarkDisputed = (r: RecoveryRecord) => r.status === "flagged";
/** Same rule as dismissing one case: never when money was promised or has arrived. */
export function canDismissCase(r: RecoveryRecord): boolean {
  if (r.status === "dismissed" || r.status === "recovered" || r.status === "credit_issued") return false;
  const f = caseFigures(r);
  return !f.promised && !f.resolved.gt(0);
}

export function invoicesCsv(invoices: Invoice[], coding?: Record<string, { bucket: string }>, tags?: Record<string, string[]>): string {
  return [safeCsvRow(["Vendor", "Number", "Date", "Due date", "Currency", "Total", "Payment status", "Credit note", "Category", "Tags", "Source file"]),
    ...invoices.map((i) => safeCsvRow([i.vendorName, i.number, i.date, i.dueDate, i.currency, i.total, paymentStatusAt(i), i.isCredit ? "yes" : "no", coding?.[i.id]?.bucket ?? "", (tags?.[i.id] ?? []).join("; "), i.origin?.file ?? ""]))].join("\r\n");
}

export function casesCsv(cases: RecoveryRecord[]): string {
  return [safeCsvRow(["Vendor", "Title", "Status", "Currency", "Claimed", "Follow-up date", "Updated"]),
    ...cases.map((r) => safeCsvRow([r.vendorName, r.title, r.status, r.currency, r.amount, r.followUpDate, r.updatedAt]))].join("\r\n");
}
