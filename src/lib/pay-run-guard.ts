import { safeCsvRow } from "./csv-safe";
import type { AuditFinding, Invoice, RecoveryRecord, RecoveryStatus } from "./types";

/** Why a bill is kept out of the payment list. */
export type HoldKind = "disputed" | "flagged" | "bank" | "timing" | "medical" | "unchecked";
export interface HoldInfo { kinds: HoldKind[]; reasons: string[] }

/** A case in these states means the vendor still owes an answer or a correction: the bill is not to be paid as it stands. */
const ACTIVE: ReadonlySet<RecoveryStatus> = new Set(["flagged", "disputed", "vendor_responded", "credit_issued"]);

/** Bills with a dispute case that is not yet recovered or dismissed. */
export function disputedBillIds(recovery: Pick<RecoveryRecord, "invoiceId" | "status">[]): Set<string> {
  return new Set(recovery.filter((r) => r.invoiceId && ACTIVE.has(r.status)).map((r) => r.invoiceId!));
}

export interface HoldInputs { open: Pick<AuditFinding, "title" | "informational">[]; disputed: boolean; bankHeadline?: string; timingHeadline?: string; medicalWaiting?: string[]; audited: boolean }

/** Everything that keeps one bill out of the payment list, or null when nothing does. */
export function holdFor(i: HoldInputs): HoldInfo | null {
  const kinds: HoldKind[] = [], reasons: string[] = [];
  if (i.disputed) { kinds.push("disputed"); reasons.push("Open dispute case"); }
  if (i.bankHeadline) { kinds.push("bank"); reasons.push(i.bankHeadline); }
  if (i.timingHeadline) { kinds.push("timing"); reasons.push(i.timingHeadline); }
  if (i.medicalWaiting?.length) { kinds.push("medical"); reasons.push(`Medical bill, not ticked yet: ${i.medicalWaiting.join("; ")}`); }
  if (!i.audited) { kinds.push("unchecked"); reasons.push("Audit not available yet"); }
  const flagged = i.open.filter((f) => !f.informational);
  if (flagged.length) { kinds.push("flagged"); reasons.push(...flagged.map((f) => f.title)); }
  return kinds.length ? { kinds, reasons } : null;
}

export interface ExportRow { invoice: Pick<Invoice, "id" | "vendorName" | "number" | "dueDate" | "currency">; /** Amount to pay, after any credit. */ amount: string; /** Credit taken off, "0.00" when none. */ credit: string; hold: HoldInfo | null }
export const PAYMENT_HEADER = ["vendor", "invoice_number", "due_date", "currency", "amount", "credit_applied", "held_override"];

/**
 * The payment list. A bill with a hold is left out unless its id is in `overrides` (the person ticked it, one bill at a time);
 * an overridden bill is kept in the file and carries the reasons it was held, so whoever pays can see it was a choice.
 */
export function buildPaymentExport(rows: ExportRow[], overrides: ReadonlySet<string> = new Set()): { csv: string; included: number; blocked: ExportRow[]; overridden: number } {
  const blocked: ExportRow[] = [];
  let overridden = 0;
  const lines: string[] = [];
  for (const r of rows) {
    if (r.hold && !overrides.has(r.invoice.id)) { blocked.push(r); continue; }
    if (r.hold) overridden += 1;
    lines.push(safeCsvRow([r.invoice.vendorName, r.invoice.number, r.invoice.dueDate, r.invoice.currency, r.amount, r.credit, r.hold ? r.hold.reasons.join(" | ") : ""]));
  }
  return { csv: [PAYMENT_HEADER.join(","), ...lines].join("\n"), included: lines.length, blocked, overridden };
}
