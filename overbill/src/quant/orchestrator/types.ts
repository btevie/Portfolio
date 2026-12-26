import type { AuditFinding, Invoice, ISODate, RecoveryRecord, Vendor, MedicalBill } from "@/lib/types";

/** Everything the pipeline may read, as plain data so it can cross to a worker. Nothing here is edited. */
export interface QuantAuditInput {
  invoiceId: string;
  invoices: Invoice[];
  recovery: RecoveryRecord[];
  vendors: Vendor[];
  medicalBills: Record<string, MedicalBill>;
  /** Open findings on this bill. */
  open: AuditFinding[];
  today: ISODate;
  /** Direct debit date the person typed, or "". */
  debitDate?: string;
  /** Approval limit for the split-billing test, 0 for none. */
  approvalLimit?: number;
  /** The person's duplicate window in days for this vendor. */
  dupDays: number;
}

export type Proof = null | boolean | number | string | Proof[] | { [key: string]: Proof };

interface Base { id: string; level: string; title: string; verdict: string }
export type AuditItem =
  | (Base & { status: "ok"; flag: boolean; proof: Proof })
  | (Base & { status: "insufficient_data" })
  | (Base & { status: "degenerate_variance" })
  /** The engine threw. Kept apart so a fault is never read as "not enough bills". */
  | (Base & { status: "error" });

export interface QuantAuditResult {
  invoiceId: string;
  engineVersion: string;
  /** SHA-256 of every input above. */
  inputHash: string;
  items: AuditItem[];
}

export type Outcome =
  | { status: "ok"; data: unknown; verdict: string; flag?: boolean }
  | { status: "insufficient_data" | "degenerate_variance"; verdict: string };

export interface Engine {
  id: string;
  level: string;
  title: string;
  /** Keys where Infinity is a documented answer rather than a broken one. */
  infinite?: readonly string[];
  run: (input: QuantAuditInput, inv: Invoice) => Outcome;
}

export const ok = (data: unknown, verdict: string, flag = false): Outcome => ({ status: "ok", data, verdict, flag });
export const need = (verdict: string): Outcome => ({ status: "insufficient_data", verdict });
export const flat = (verdict: string): Outcome => ({ status: "degenerate_variance", verdict });
