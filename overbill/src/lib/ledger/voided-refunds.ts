import { toMinor, fromMinor } from "../engine/minor";
import { caseFigures } from "../recovery";
import type { AppState, Invoice } from "../types";

/**
 * What is still owed back on a voided bill after the refunds and credits you already recorded against it, so a partial refund is
 * counted once and a refund never shows as owed twice. Integer minor units; the result is never negative and never above what was paid.
 */
export interface VoidedRefundDue { invoiceId: string; currency: string; paid: string; back: string; due: string }

const paidOf = (i: Invoice): string => (i.paymentStatus === "paid" ? i.total : i.paidAmount ?? "0");

export function voidedRefundsDue(state: Pick<AppState, "invoices" | "recovery">): VoidedRefundDue[] {
  const out: VoidedRefundDue[] = [];
  for (const i of state.invoices) {
    if (!i.voided || i.isCredit) continue;
    const cur = i.currency, paid = toMinor(paidOf(i), cur);
    if (paid <= BigInt(0)) continue;
    // Cases on this bill: what has arrived (refund received or credit applied). Dismissed cases count for nothing.
    let back = BigInt(0);
    for (const r of state.recovery) if (r.invoiceId === i.id && r.currency === cur) { const f = caseFigures(r); back += toMinor(f.received.plus(f.applied).toFixed(8), cur); }
    const capped = back > paid ? paid : back, due = paid - capped;
    out.push({ invoiceId: i.id, currency: cur, paid: fromMinor(paid, cur), back: fromMinor(capped, cur), due: fromMinor(due, cur) });
  }
  return out.filter((x) => toMinor(x.due, x.currency) > BigInt(0));
}
