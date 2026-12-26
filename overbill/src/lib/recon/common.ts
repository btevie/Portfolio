import { D, Decimal, formatMoney, isValidDecimal } from "../audit/money";
import { daysBetween, parseISO } from "../audit/normalize";
import { realBills } from "../parity/bills";
import type { Invoice, ISODate } from "../types";

/** Findings of the reconciliation, dispute-guard, scale and rate-hold checks. They sit beside the audit findings and never change them. */
export type ReconKind =
  | "quote_rate_drift" | "quote_qty_drift" | "orphan_charge" | "statement_amount" | "payment_mismatch" | "credit_mismatch"
  | "late_fee_in_dispute" | "wash_credit" | "unit_scale" | "compressed_window" | "cutoff_shift" | "rate_reapplied"
  | "line_header_offset" | "batch_mismatch" | "rate_schedule_drift"
  | "balance_break" | "balance_gap" | "unapplied_credit" | "dormant_vendor" | "new_payee_risk" | "payment_unmatched" | "payment_misapplied"
  | "stale_service" | "expired_po" | "vague_lump_sum" | "uncleared_payment"
  | "vendor_lookalike" | "remit_drift" | "approval_threshold" | "off_cycle" | "credit_aging" | "disputed_rebill" | "insurer_delta"
  | "figures_conflict" | "regime_shift" | "one_off_spike" | "window_comovement";

export interface ReconFinding {
  id: string; kind: ReconKind; severity: "low" | "medium" | "high"; vendorId: string; vendorName: string; invoiceId?: string; date: ISODate; currency: string;
  title: string; detail: string; expected: string; actual: string;
  /** Exact money in question, "0.00" when none. Computed in whole cents. */
  amount: string; evidence: string[]; uncertainty: string;
}

/** Whole cents of a decimal string; an invalid string is 0. */
export const cents = (v: string | Decimal): number => (typeof v === "string" && !isValidDecimal(v) ? 0 : D(v).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber());
export const fromCents = (c: number): string => (c / 100).toFixed(2);
export const money = (v: string, cur: string) => formatMoney(v, cur as never);
export const dayDiff = (a: ISODate, b: ISODate) => { const x = parseISO(a), y = parseISO(b); return x === null || y === null ? 0 : daysBetween(x, y); };
export const addDays = (d: ISODate, n: number): ISODate => new Date((parseISO(d) ?? 0) + n * 86_400_000).toISOString().slice(0, 10);

export const median = (v: Decimal[]): Decimal => {
  const s = [...v].sort((a, b) => a.cmp(b)), m = s.length >> 1;
  return s.length % 2 ? s[m] : s[m - 1].plus(s[m]).div(2);
};
/** The k in `ratio` = 10^k for k = ±1, ±2, ±3 within `tol` (relative), or null. */
export function powerOfTen(ratio: Decimal, tol = 0.02): number | null {
  if (!ratio.isFinite() || ratio.lte(0)) return null;
  for (const k of [1, 2, 3, -1, -2, -3]) { const t = D(10).pow(k); if (ratio.div(t).minus(1).abs().lte(tol)) return k; }
  return null;
}

export const billsByVendor = (invoices: Invoice[]): Map<string, Invoice[]> => {
  const out = new Map<string, Invoice[]>();
  for (const b of realBills(invoices)) { const k = `${b.vendorId}|${b.currency}`; (out.get(k) ?? out.set(k, []).get(k)!).push(b); }
  return out;
};

export function make(inv: Pick<Invoice, "id" | "vendorId" | "vendorName" | "date" | "currency"> | null, b: Omit<ReconFinding, "id" | "vendorId" | "vendorName" | "invoiceId" | "date" | "currency"> & { key: string; vendorId?: string; vendorName?: string; date?: ISODate; currency?: string }): ReconFinding {
  const { key, ...rest } = b;
  return { vendorId: inv?.vendorId ?? "", vendorName: inv?.vendorName ?? "", date: inv?.date ?? "", currency: inv?.currency ?? "", ...(inv?.id ? { invoiceId: inv.id } : {}), ...rest, id: `recon:${b.kind}:${key}` };
}
