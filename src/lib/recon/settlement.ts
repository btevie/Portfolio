/**
 * Settling bills with payments, exactly. One payment may cover several bills, several payments may cover one bill, and a payment may arrive
 * short by a fee the bank or processor took. Deterministic: exact decimals, payments in date order, ties broken by id, nothing guessed.
 *
 * What a payment is called:
 *  - exact          it matches what was due.
 *  - fee_netted     it is short by a fee that was stated, or that is within the fee rule you set. The bill counts as settled.
 *  - fee_excess     the fee is above what the rule allows. The excess is a possible overcharge.
 *  - partial        short, with no fee to explain it. The balance stays open. This is an instalment, not an error.
 *  - underpayment   short on a bill your records call paid. Something is missing.
 *  - overpayment    more than was due. The rest is owed back or is a credit on account.
 *  - ambiguous      no reference, and more than one set of bills adds up to it. Nothing is allocated.
 *  - unmatched      no bill could be found for it.
 */
import { D, Decimal, isValidDecimal } from "../audit/money";
import { normalizeInvoiceNumber } from "../audit/normalize";
import type { Invoice, ISODate } from "../types";
import { isLiveBill } from "../ledger/adjustments";
import { timeliness, type Timeliness } from "../timing";
import { make, money, type ReconFinding } from "./common";

export interface Payment { id: string; vendorId: string; currency: string; date: ISODate; /** What arrived. */ amount: string; /** A fee taken before it arrived, when the remittance states one. */ fee?: string; /** Invoice numbers the payment names, in order. */ refs?: string[]; /** When it showed on the bank or card statement, if later than `date`. */ posted?: ISODate; /** When it cleared, if known. `date` stays the day it was sent. */ settled?: ISODate }
/** The most a fee may be: `pct` percent of what was settled plus `fixed`. Set by the person; there is no default, so no fee is assumed legitimate. */
export interface FeeRule { pct: string; fixed: string }
export type PaymentClass = "exact" | "fee_netted" | "fee_excess" | "partial" | "underpayment" | "overpayment" | "ambiguous" | "unmatched";
export type BillStatus = "unpaid" | "partial" | "settled" | "overpaid";

export interface Allocation { paymentId: string; invoiceId: string; amount: string; /** Fee netted against this bill. */ fee: string; inferred: boolean }
export interface PaymentOutcome { paymentId: string; class: PaymentClass; gross: string; allocated: string; unallocated: string; fee: string; /** What is short (positive) against the bills it targeted. */ shortfall: string; /** Fee above the rule's allowance. */ excessFee: string; invoiceIds: string[]; inferred: boolean; note: string }
export interface BillSettlement { invoiceId: string; due: string; applied: string; fee: string; remaining: string; status: BillStatus; /** Paid beyond what was due. */ overpaid: string; payments: number; /** Payments received so far, oldest first. */ installments: { paymentId: string; date: ISODate; amount: string; posted?: ISODate; settled?: ISODate }[]; /** Against the due day: sent in time, in time but cleared later (a lag, not lateness), or late. Absent while nothing is received. */ timing?: Timeliness }
export interface Settlement { allocations: Allocation[]; payments: PaymentOutcome[]; bills: BillSettlement[] }

const MAX_SUBSET = 16;
const fmt = (v: Decimal) => v.toFixed(Math.max(2, v.decimalPlaces()));
const valid = (v: string | undefined) => v !== undefined && isValidDecimal(v) && !v.startsWith("-");
const allowance = (rule: FeeRule | undefined, base: Decimal): Decimal => (rule && valid(rule.pct) && valid(rule.fixed) ? base.times(D(rule.pct)).div(100).plus(D(rule.fixed)) : D(0));

export function settle(input: { invoices: Invoice[]; payments: Payment[]; credited?: ReadonlyMap<string, Decimal>; feeRule?: FeeRule; slack?: string }): Settlement {
  const slack = valid(input.slack) ? D(input.slack!) : D(0);
  const bills = input.invoices.filter(isLiveBill).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const due = new Map(bills.map((b) => [b.id, Decimal.max(0, D(b.total).minus(input.credited?.get(b.id) ?? 0))]));
  const over = new Map(bills.map((b) => [b.id, D(0)]));
  const applied = new Map(bills.map((b) => [b.id, D(0)])), feeOn = new Map(bills.map((b) => [b.id, D(0)]));
  const received = new Map<string, Settlement["bills"][number]["installments"]>();
  const left = (id: string) => Decimal.max(0, due.get(id)!.minus(applied.get(id)!).minus(feeOn.get(id)!));
  const allocations: Allocation[] = [], outcomes: PaymentOutcome[] = [];

  const payments = input.payments.filter((p) => valid(p.amount) && D(p.amount).gt(0)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const p of payments) {
    const cash = D(p.amount), stated = valid(p.fee) ? D(p.fee!) : D(0), gross = cash.plus(stated);
    const mine = bills.filter((b) => b.vendorId === p.vendorId && b.currency === p.currency);
    const open = mine.filter((b) => left(b.id).gt(0));
    let targets: Invoice[] = [], inferred = false;
    const refs = (p.refs ?? []).map(normalizeInvoiceNumber).filter(Boolean);
    if (refs.length) {
      for (const r of refs) { const b = mine.find((x) => normalizeInvoiceNumber(x.number) === r && !targets.includes(x)); if (b) targets.push(b); }
    } else if (open.length && open.length <= MAX_SUBSET) {
      // No reference: only a single exact answer is accepted. Two sets that both add up leave the payment unallocated.
      const sets: Invoice[][] = [];
      for (let mask = 1; mask < 1 << open.length; mask++) {
        const pick = open.filter((_, k) => mask & (1 << k));
        const sum = pick.reduce((a, b) => a.plus(left(b.id)), D(0));
        const gap = sum.minus(gross); // positive: the payment is short of this set
        if (gap.isZero() || (stated.isZero() && gap.gt(0) && gap.lte(allowance(input.feeRule, sum).plus(slack)) && allowance(input.feeRule, sum).gt(0))) sets.push(pick);
        if (sets.length > 1) break;
      }
      if (sets.length === 1) { targets = sets[0]; inferred = true; }
      else if (sets.length > 1) { outcomes.push({ paymentId: p.id, class: "ambiguous", gross: fmt(gross), allocated: "0.00", unallocated: fmt(gross), fee: fmt(stated), shortfall: "0.00", excessFee: "0.00", invoiceIds: [], inferred: false, note: "More than one set of bills adds up to this payment and it names no invoice. Nothing was allocated." }); continue; }
    }
    if (!targets.length) { outcomes.push({ paymentId: p.id, class: "unmatched", gross: fmt(gross), allocated: "0.00", unallocated: fmt(gross), fee: fmt(stated), shortfall: "0.00", excessFee: "0.00", invoiceIds: [], inferred: false, note: refs.length ? "No saved bill matches the invoice numbers on this payment." : "No open bill of this vendor fits this payment." }); continue; }

    // Fill the targets in the order named (or oldest due first when inferred). Cash goes first; the stated fee settles what cash cannot.
    let pool = gross, cashLeft = cash, shortAfter = D(0);
    const targeted = targets.reduce((a, b) => a.plus(left(b.id)), D(0));
    const shortfall = Decimal.max(0, targeted.minus(gross));
    const implied = stated.isZero() && shortfall.gt(0) && shortfall.lte(allowance(input.feeRule, targeted).plus(slack)) && allowance(input.feeRule, targeted).gt(0) ? shortfall : D(0);
    const feeTotal = stated.plus(implied);
    pool = gross.plus(implied);
    let feeLeft = feeTotal;
    for (const b of targets) {
      const take = Decimal.min(pool, left(b.id));
      if (!take.gt(0)) continue;
      const fromFee = Decimal.min(feeLeft, take.minus(Decimal.min(cashLeft, take))), fromCash = take.minus(fromFee);
      applied.set(b.id, applied.get(b.id)!.plus(fromCash)); feeOn.set(b.id, feeOn.get(b.id)!.plus(fromFee));
      cashLeft = cashLeft.minus(fromCash); feeLeft = feeLeft.minus(fromFee); pool = pool.minus(take);
      allocations.push({ paymentId: p.id, invoiceId: b.id, amount: fmt(fromCash), fee: fmt(fromFee), inferred });
      if (fromCash.gt(0)) received.set(b.id, [...(received.get(b.id) ?? []), { paymentId: p.id, date: p.date, amount: fmt(fromCash), ...(p.posted ? { posted: p.posted } : {}), ...(p.settled ? { settled: p.settled } : {}) }]);
    }
    if (pool.gt(0)) { const last = targets[targets.length - 1]; over.set(last.id, over.get(last.id)!.plus(pool)); } // the surplus belongs to the last bill it was meant for
    shortAfter = targets.reduce((a, b) => a.plus(left(b.id)), D(0));
    const allowed = allowance(input.feeRule, targeted).plus(slack);
    const excess = input.feeRule && feeTotal.gt(0) ? Decimal.max(0, feeTotal.minus(allowed)) : D(0);
    const claimedPaid = targets.some((b) => b.paymentStatus === "paid" && left(b.id).gt(0)); // a paid bill that is itself still short, not a paid bill that was filled and an unpaid one left over
    let cls: PaymentClass, note: string;
    if (pool.gt(0)) { cls = "overpayment"; note = `${fmt(pool)} more than was due. Ask for it back or as credit.`; }
    else if (excess.gt(0)) { cls = "fee_excess"; note = `The fee of ${fmt(feeTotal)} is ${fmt(excess)} above what your fee rule allows.`; }
    else if (feeTotal.gt(0) && shortAfter.isZero()) { cls = "fee_netted"; note = `Short by a fee of ${fmt(feeTotal)}${stated.gt(0) ? " stated on the remittance" : " within your fee rule"}${input.feeRule ? "" : ". No fee rule is set, so the amount is not checked"}.`; }
    else if (shortAfter.gt(0)) { cls = claimedPaid ? "underpayment" : "partial"; note = (claimedPaid ? `${fmt(shortAfter)} is missing on bills your records call paid.` : `${fmt(shortAfter)} is still open after this payment.`) + (feeTotal.gt(0) ? ` The fee of ${fmt(feeTotal)} does not explain the whole gap.` : ""); }
    else { cls = "exact"; note = "Matches what was due."; }
    outcomes.push({ paymentId: p.id, class: cls, gross: fmt(gross), allocated: fmt(gross.plus(implied).minus(pool)), unallocated: fmt(pool), fee: fmt(feeTotal), shortfall: fmt(shortAfter), excessFee: fmt(excess), invoiceIds: targets.map((b) => b.id), inferred, note });
  }

  const result: BillSettlement[] = bills.map((b) => {
    const d = due.get(b.id)!, a = applied.get(b.id)!, f = feeOn.get(b.id)!, rem = left(b.id);
    const o = over.get(b.id)!;
    const status: BillStatus = rem.gt(0) ? (a.plus(f).gt(0) ? "partial" : "unpaid") : o.gt(0) ? "overpaid" : "settled";
    const inst = received.get(b.id) ?? [];
    // Judged on the last payment that finished the bill: when it was sent against the due day, and when it cleared.
    const last = inst[inst.length - 1];
    const timing = last && status !== "unpaid" && status !== "partial" ? timeliness(b.dueDate, { sent: last.date, posted: last.posted, settled: last.settled }) : undefined;
    return { invoiceId: b.id, due: fmt(d), applied: fmt(a), fee: fmt(f), remaining: fmt(rem), status, overpaid: fmt(o), payments: inst.length, installments: inst, ...(timing ? { timing } : {}) };
  });
  return { allocations, payments: outcomes, bills: result };
}

/** Only what needs a person: fee excess, underpayment, overpayment, unmatched and ambiguous. Exact, fee-netted and partial payments are normal and raise nothing. */
export function settlementFindings(s: Settlement, invoices: Invoice[], payments: Payment[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  const byId = new Map(invoices.map((i) => [i.id, i])), pay = new Map(payments.map((p) => [p.id, p]));
  const left = new Map(s.bills.map((b) => [b.invoiceId, D(b.remaining)])), counted = new Set<string>();
  for (const o of s.payments) {
    if (o.class === "exact" || o.class === "fee_netted" || o.class === "partial") continue;
    const p = pay.get(o.paymentId);
    if (!p) continue;
    // Later payments may have settled what this one left short, and two payments must not both report the same missing balance.
    let shortfall = o.shortfall;
    if (o.class === "underpayment") {
      const still = o.invoiceIds.filter((id) => !counted.has(id) && (left.get(id) ?? D(0)).gt(0));
      if (!still.length) continue;
      shortfall = still.reduce((a, id) => a.plus(left.get(id)!), D(0)).toFixed(2);
      still.forEach((id) => counted.add(id));
    }
    const inv = byId.get(o.invoiceIds[0] ?? "") ?? null;
    const amount = o.class === "fee_excess" ? o.excessFee : o.class === "underpayment" ? shortfall : o.class === "overpayment" ? o.unallocated : "0.00";
    const titles: Record<string, string> = { fee_excess: "Fee above what you allowed", underpayment: "Paid short on a bill marked paid", overpayment: "Paid more than was due", ambiguous: "Payment could not be matched to bills", unmatched: "Payment with no matching bill" };
    out.push(make(inv ?? { id: "", vendorId: p.vendorId, vendorName: "", date: p.date, currency: p.currency }, {
      key: `settle:${o.paymentId}`, kind: "payment_mismatch", severity: o.class === "ambiguous" || o.class === "unmatched" ? "low" : "medium", title: titles[o.class], detail: o.note,
      expected: money(o.gross, p.currency), actual: money(o.allocated, p.currency), amount, evidence: [`Payment ${p.id} on ${p.date}: ${money(p.amount, p.currency)}${p.fee ? ` plus fee ${money(p.fee, p.currency)}` : ""}`],
      uncertainty: o.class === "fee_excess" ? "Your fee rule may be out of date." : "A payment still in transit or sent without a reference would look like this.",
    }));
  }
  return out;
}
