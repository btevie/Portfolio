import { resolveQuant } from "@/lib/audit/quant-config";
import { isVerified } from "@/lib/audit/verified";
import type { AppState, AuditFinding, Invoice, ISODate } from "@/lib/types";
import type { QuantAuditInput } from "./types";

/** The parts of the saved state the engines read, for one bill. */
export function auditInput(state: AppState, inv: Invoice, open: AuditFinding[], today: ISODate, typed: { debitDate?: string; approvalLimit?: number } = {}): QuantAuditInput {
  return {
    invoiceId: inv.id, invoices: state.invoices.filter((i) => i.id === inv.id || isVerified(i)), recovery: state.recovery, vendors: state.vendors, medicalBills: state.medicalBills ?? {},
    open, today, debitDate: typed.debitDate ?? "", approvalLimit: typed.approvalLimit ?? 0,
    dupDays: resolveQuant(state.settings.quant, { vendorId: inv.vendorId }).dupDays,
  };
}
