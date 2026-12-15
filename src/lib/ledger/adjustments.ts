/**
 * Voided, superseded and prior-period adjustments. Pure and deterministic: exact decimals, no clock, nothing is written.
 *
 *  - A voided bill (cancelled, or replaced by a corrected one) stays on record but is not owed, not spend and not a payable.
 *  - Money already paid on a voided bill is a refund owed to you, not a settled bill.
 *  - A credit applied before payment lowers what is paid; after payment it leaves money owed back. Both are named, never netted silently.
 *  - A change made after a month was signed off never rewrites that month. It is listed as an adjustment to carry into the current month.
 */
import { D, Decimal } from "../audit/money";
import { parseISO } from "../audit/normalize";
import type { AppState, Invoice, ISODate } from "../types";

export const isVoided = (i: Pick<Invoice, "voided">): boolean => !!i.voided;
/** Bills that count as owed or spent: not a credit note, not simulated, not voided. */
export const isLiveBill = (i: Pick<Invoice, "voided" | "isCredit" | "extraction">): boolean => !i.voided && !i.isCredit && i.extraction !== "mock";

const fmt = (v: Decimal) => v.toFixed(Math.max(2, v.decimalPlaces()));
const paidOf = (i: Invoice) => (i.paymentStatus === "paid" ? D(i.total) : D(i.paidAmount));

export type VoidResult = { ok: true; invoices: Invoice[] } | { ok: false; error: string };

/** Marks a bill voided. A replacement must be a different bill of the same vendor and currency, and not itself voided. */
export function voidInvoice(invoices: Invoice[], id: string, on: ISODate, opts: { reason?: string; supersededBy?: string } = {}): VoidResult {
  const inv = invoices.find((i) => i.id === id);
  if (!inv) return { ok: false, error: "That bill was not found." };
  if (inv.isCredit) return { ok: false, error: "A credit note cannot be voided. Reverse its settlement instead." };
  if (inv.voided) return { ok: false, error: "This bill is already voided." };
  if (parseISO(on) === null) return { ok: false, error: "Enter the date it was voided." };
  const by = opts.supersededBy;
  if (by) {
    const next = invoices.find((i) => i.id === by);
    if (!next || next.id === id || next.isCredit) return { ok: false, error: "The replacement must be another bill." };
    if (next.vendorId !== inv.vendorId || next.currency !== inv.currency) return { ok: false, error: "The replacement must be from the same vendor and in the same currency." };
    if (next.voided) return { ok: false, error: "The replacement is itself voided." };
  }
  const reason = opts.reason?.trim().slice(0, 300);
  return { ok: true, invoices: invoices.map((i) => (i.id === id ? { ...i, voided: { on, ...(reason ? { reason } : {}), ...(by ? { supersededBy: by } : {}) } } : i)) };
}

/** Undoes a void. Nothing else changes, so payments and credits come back exactly as they were. */
export function restoreInvoice(invoices: Invoice[], id: string): Invoice[] {
  return invoices.map((i) => { if (i.id !== id || !i.voided) return i; const { voided: _v, ...rest } = i; void _v; return rest; });
}

export interface VoidedPayment { invoiceId: string; currency: string; paid: string; reason: "voided_with_payment"; text: string }
/** Voided bills that still carry a recorded payment: that money should come back, or move to the replacement bill. */
export function refundsOnVoided(state: Pick<AppState, "invoices">): VoidedPayment[] {
  const out: VoidedPayment[] = [];
  for (const i of state.invoices) {
    if (!i.voided || i.isCredit) continue;
    const paid = paidOf(i);
    if (!paid.gt(0)) continue;
    const to = i.voided.supersededBy ? state.invoices.find((x) => x.id === i.voided!.supersededBy) : undefined;
    out.push({ invoiceId: i.id, currency: i.currency, paid: fmt(paid), reason: "voided_with_payment",
      text: to ? `${i.number} was voided after ${fmt(paid)} was paid. Ask for it back, or ask the vendor to apply it to ${to.number}.` : `${i.number} was voided after ${fmt(paid)} was paid. Ask the vendor for a refund.` });
  }
  return out;
}

/** Superseded chains that cannot be trusted: the replacement is gone or is itself voided (the original then covers nothing). */
export function brokenReplacements(state: Pick<AppState, "invoices">): { invoiceId: string; replacementId: string; why: "missing" | "voided" }[] {
  const by = new Map(state.invoices.map((i) => [i.id, i]));
  const out: { invoiceId: string; replacementId: string; why: "missing" | "voided" }[] = [];
  for (const i of state.invoices) {
    const r = i.voided?.supersededBy;
    if (!r) continue;
    const next = by.get(r);
    if (!next) out.push({ invoiceId: i.id, replacementId: r, why: "missing" });
    else if (next.voided) out.push({ invoiceId: i.id, replacementId: r, why: "voided" });
  }
  return out;
}

export interface CreditTiming { creditId: string; invoiceId: string; amount: string; date: ISODate | null; /** The day it was recorded here, for when no date was given. */ recordedOn: string; when: "before_payment" | "after_payment" | "unknown"; effect: string }
/**
 * Each credit applied to a bill, placed before or after the day the bill was paid. Before: pay the lower amount. After: the credit is money owed back,
 * unless the bill was only part paid and the credit fits inside what is still open. Without a payment date the timing is "unknown", not guessed.
 */
export function creditTimings(state: Pick<AppState, "invoices" | "credits">, inv: Invoice): CreditTiming[] {
  const out: CreditTiming[] = [];
  const total = D(inv.total);
  for (const rec of state.credits) {
    const credit = state.invoices.find((c) => c.id === rec.creditId);
    if (!credit?.isCredit || credit.voided) continue;
    const reversed = new Set(rec.events.filter((e) => e.kind === "reversed" && e.reverses).map((e) => e.reverses));
    for (const e of rec.events) {
      if (e.kind !== "applied" || e.invoiceId !== inv.id || reversed.has(e.id) || !e.amount || !D(e.amount).gt(0)) continue;
      const date = e.date && parseISO(e.date) !== null ? e.date : null;
      const paidDay = inv.paidOn && parseISO(inv.paidOn) !== null ? inv.paidOn : null;
      const paid = paidOf(inv);
      const when: CreditTiming["when"] = !paid.gt(0) ? "before_payment" : !date || !paidDay ? "unknown" : date <= paidDay ? "before_payment" : "after_payment";
      const amount = D(e.amount);
      const effect = when === "before_payment" ? `Applied before payment: pay ${fmt(Decimal.max(0, total.minus(amount)))}, not ${fmt(total)}.`
        : when === "after_payment" ? `Applied after ${fmt(paid)} was paid: ${fmt(Decimal.min(amount, Decimal.max(0, paid.plus(amount).minus(total))))} of it is owed back${paid.lt(total) ? ", and the rest lowers the balance still open" : ""}.`
        : "No payment date is recorded, so it is not clear whether this credit came before or after payment.";
      out.push({ creditId: credit.id, invoiceId: inv.id, amount: fmt(amount), date, recordedOn: e.at.slice(0, 10), when, effect });
    }
  }
  return out.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.creditId.localeCompare(b.creditId));
}

export interface PriorPeriodAdjustment { period: string; invoiceId: string; kind: "voided" | "credit_applied"; currency: string; /** Change to what is owed, negative lowers it. */ amount: string; on: ISODate; text: string }
const periodOf = (d: string) => d.slice(0, 7);

/**
 * Changes made after a month was signed off that touch that month's bills. The closed month keeps the figures it was signed with;
 * these are listed so the person can carry them into the open month (`carry`) instead of reopening the old one.
 */
export function priorPeriodAdjustments(state: Pick<AppState, "invoices" | "credits" | "ap">, currentPeriod: string): { items: PriorPeriodAdjustment[]; carry: { currency: string; amount: string }[] } {
  const signed = state.ap?.signoffs ?? {};
  const items: PriorPeriodAdjustment[] = [];
  for (const inv of state.invoices) {
    if (inv.isCredit || inv.extraction === "mock") continue;
    const period = periodOf(inv.date);
    const so = signed[period];
    if (!so || period >= currentPeriod) continue;
    const closedOn = so.at.slice(0, 10);
    if (inv.voided && inv.voided.on > closedOn) {
      const owed = D(inv.total).minus(paidOf(inv).gt(D(inv.total)) ? D(inv.total) : paidOf(inv));
      items.push({ period, invoiceId: inv.id, kind: "voided", currency: inv.currency, amount: fmt(owed.negated()), on: inv.voided.on, text: `${inv.number} (${period}) was voided on ${inv.voided.on}, after that month was signed off. The ${period} figures are unchanged; ${fmt(owed)} comes off what you owe in ${currentPeriod}.` });
    }
    if (inv.voided) continue; // its credits no longer apply to anything
    for (const t of creditTimings(state as Pick<AppState, "invoices" | "credits">, inv)) {
      const on = t.date ?? t.recordedOn; // an undated credit counts from the day it was recorded
      if (on <= closedOn) continue;
      // Only a credit that lowers what is still owed is carried: money owed back after payment, or a credit whose timing is unknown, is not counted as a lower payable.
      const credit = D(t.amount), paid = paidOf(inv), owedBack = Decimal.min(credit, Decimal.max(0, paid.plus(credit).minus(D(inv.total))));
      const lowers = t.when === "before_payment" ? credit : t.when === "after_payment" ? credit.minus(owedBack) : D(0);
      items.push({ period, invoiceId: inv.id, kind: "credit_applied", currency: inv.currency, amount: fmt(lowers.negated()), on, text: `A credit of ${t.amount} was applied to ${inv.number} (${period}) after sign-off. ${t.effect}` });
    }
  }
  items.sort((a, b) => a.on.localeCompare(b.on) || a.invoiceId.localeCompare(b.invoiceId) || a.kind.localeCompare(b.kind));
  const carry = [...new Set(items.map((i) => i.currency))].sort().map((currency) => ({ currency, amount: fmt(items.filter((i) => i.currency === currency).reduce((a, i) => a.plus(D(i.amount)), D(0))) }));
  return { items, carry };
}
