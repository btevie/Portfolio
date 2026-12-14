/**
 * One bill's money trail across re-sent copies, credit notes, part payments, disputes, promises and vendor statement rows.
 * Derived only from what is saved; nothing here changes a record or says a payment happened.
 */
import { isDuplicateCopy } from "../audit/history";
import { D, Decimal, formatMoney } from "../audit/money";
import { normalizeInvoiceNumber } from "../audit/normalize";
import { creditPosition, creditedByInvoice, creditedForCopies } from "../credits";
import { isSimulated } from "../evidence";
import type { Statement, StatementLine } from "../recon/reconcile";
import { caseFigures } from "../recovery";
import type { AppState, Invoice } from "../types";

export type ConflictKind = "paid_twice" | "copy_already_paid" | "overpaid" | "credit_before_payment" | "paid_while_disputed" | "promise_and_credit" | "recovered_above_bill" | "statement_payment_unrecorded";
export interface Conflict { kind: ConflictKind; when: "before_payment" | "after_payment"; amount: string; text: string; refs: string[] }
export interface BillPosition {
  invoiceId: string; copyIds: string[]; currency: string;
  /** Exact decimal strings. */
  billed: string; credited: string; paid: string; returned: string; outstanding: string; overpaid: string;
  disputed: string; promised: string;
  creditIds: string[]; caseIds: string[];
  statementRows: (StatementLine & { statementId: string })[];
  conflicts: Conflict[];
}

type Src = Pick<AppState, "invoices" | "credits" | "recovery">;
const ACTIVE = new Set(["disputed", "vendor_responded", "credit_issued"]);
const add = (xs: Decimal[]) => xs.reduce((a, b) => a.plus(b), D(0));
const pos = (v: Decimal) => Decimal.max(v, 0);

export function billPosition(state: Src, inv: Invoice, statements: Statement[] = [], credited = creditedByInvoice(state)): BillPosition {
  const copies = [inv, ...state.invoices.filter((i) => i.id !== inv.id && !i.isCredit && !isSimulated(i) && isDuplicateCopy(i, inv))];
  const ids = new Set(copies.map((c) => c.id));
  const m = (v: Decimal) => formatMoney(v, inv.currency);
  const total = D(inv.total);
  const paidOf = (i: Invoice) => (i.paymentStatus === "paid" ? D(i.total) : D(i.paidAmount));

  const creditNotes = state.invoices.filter((i) => i.isCredit && !isSimulated(i)).map((c) => creditPosition(state, c)).filter((p) => p.credit.currency === inv.currency);
  const mine = creditNotes.filter((p) => (p.related && ids.has(p.related.id)) || p.live.some((e) => e.kind === "applied" && e.invoiceId && ids.has(e.invoiceId)));
  // Credit reversing this bill, and where each credit's value went: cash back, used on another bill, or used here from elsewhere.
  const reduced = creditedForCopies(credited, [...ids], inv.total);
  const linkedHere = mine.filter((p) => p.related && ids.has(p.related.id));
  const movedAway = add(linkedHere.flatMap((p) => p.live.filter((e) => e.kind === "refunded" || (e.kind === "applied" && e.invoiceId && !ids.has(e.invoiceId))).map((e) => D(e.amount))));
  const appliedHere = add(mine.filter((p) => !(p.related && ids.has(p.related.id))).flatMap((p) => p.live.filter((e) => e.kind === "applied" && e.invoiceId && ids.has(e.invoiceId)).map((e) => D(e.amount))));

  const cases = state.recovery.filter((r) => r.invoiceId && ids.has(r.invoiceId) && r.currency === inv.currency && r.status !== "dismissed");
  const figures = cases.map((r) => ({ r, f: caseFigures(r) }));
  const paid = add(copies.map(paidOf));
  const returned = movedAway.plus(add(figures.map((x) => x.f.received)));
  const due = pos(total.minus(reduced).minus(appliedHere));
  const cash = paid.minus(returned);
  const outstanding = pos(due.minus(cash));
  const overpaid = pos(cash.minus(due));
  const disputed = Decimal.min(total, add(figures.filter((x) => ACTIVE.has(x.r.status)).map((x) => x.f.claimed)));
  const promised = add(figures.filter((x) => x.f.promised).map((x) => x.f.outstanding));

  const num = normalizeInvoiceNumber(inv.number);
  const statementRows = statements.filter((s) => s.vendorId === inv.vendorId && s.currency === inv.currency)
    .flatMap((s) => s.lines.filter((l) => num && normalizeInvoiceNumber(l.ref) === num).map((l) => ({ ...l, statementId: s.id })));
  // The same row in two uploaded statements is one payment, not two.
  const payRows = [...new Map(statementRows.filter((l) => l.kind === "payment").map((l) => [`${l.date}|${l.amount}|${l.description}`, l])).values()];
  const onStatement = add(payRows.map((l) => D(l.amount)));

  const conflicts: Conflict[] = [];
  const flag = (kind: ConflictKind, when: Conflict["when"], amount: Decimal, text: string, refs: string[]) => conflicts.push({ kind, when, amount: amount.toFixed(2), text, refs });
  const paidCopies = copies.filter((c) => paidOf(c).gt(0));
  if (paidCopies.length > 1 && paid.gt(total)) flag("paid_twice", "after_payment", paid.minus(total), `Payments are recorded on ${paidCopies.length} copies of this bill, ${m(paid)} against a total of ${m(total)}.`, paidCopies.map((c) => c.id));
  else if (overpaid.gt(0)) flag("overpaid", "after_payment", overpaid, `After credits, ${m(due)} was due but ${m(cash)} is recorded as paid. Ask for ${m(overpaid)} back or as credit.`, [...linkedHere.map((p) => p.credit.id), ...ids]);
  if (copies.length > 1 && paidCopies.length && copies.some((c) => c.paymentStatus !== "paid" && !paidOf(c).gt(0))) flag("copy_already_paid", "before_payment", Decimal.min(paid, total), `A copy of this bill already has a payment recorded (${m(paid)}). Do not pay it again.`, [...ids]);
  if (outstanding.gt(0) && (reduced.gt(0) || appliedHere.gt(0))) flag("credit_before_payment", "before_payment", outstanding, `Credit of ${m(reduced.plus(appliedHere))} applies: pay ${m(outstanding)}, not ${m(total)}.`, mine.map((p) => p.credit.id));
  if (disputed.gt(0) && cash.gt(total.minus(disputed))) flag("paid_while_disputed", "after_payment", Decimal.min(disputed, cash.minus(total.minus(disputed))), `${m(disputed)} is in dispute, and part of it is already paid.`, cases.map((c) => c.id));
  const openCredit = add(linkedHere.map((p) => p.remaining));
  if (promised.gt(0) && openCredit.gt(0)) flag("promise_and_credit", cash.gt(0) ? "after_payment" : "before_payment", Decimal.min(promised, openCredit), `A promise of ${m(promised)} and an unused credit note both point at this bill. Check they are not the same money before counting both.`, [...cases.map((c) => c.id), ...linkedHere.map((p) => p.credit.id)]);
  const back = add(figures.map((x) => x.f.resolved)).plus(reduced);
  if (back.gt(total)) flag("recovered_above_bill", "after_payment", back.minus(total), `Credits and recorded recoveries add up to ${m(back)}, more than the ${m(total)} billed. One of them may be counted twice.`, [...cases.map((c) => c.id), ...linkedHere.map((p) => p.credit.id)]);
  if (onStatement.gt(paid)) flag("statement_payment_unrecorded", paid.gt(0) ? "after_payment" : "before_payment", onStatement.minus(paid), `The vendor statement shows ${m(onStatement)} paid against ${inv.number}; ${m(paid)} is recorded here.`, payRows.map((l) => l.statementId));

  const s = (v: Decimal) => v.toFixed(2);
  return {
    invoiceId: inv.id, copyIds: [...ids], currency: inv.currency,
    billed: s(total), credited: s(reduced.plus(appliedHere)), paid: s(paid), returned: s(returned), outstanding: s(outstanding), overpaid: s(overpaid), disputed: s(disputed), promised: s(promised),
    creditIds: mine.map((p) => p.credit.id), caseIds: cases.map((c) => c.id), statementRows, conflicts,
  };
}

/** Every real bill's position, each set of copies once (the first record stands for the set). */
export function allPositions(state: Src, statements: Statement[] = []): BillPosition[] {
  const credited = creditedByInvoice(state);
  const seen = new Set<string>();
  const out: BillPosition[] = [];
  for (const inv of state.invoices) {
    if (inv.isCredit || isSimulated(inv) || seen.has(inv.id)) continue;
    const p = billPosition(state, inv, statements, credited);
    p.copyIds.forEach((id) => seen.add(id));
    out.push(p);
  }
  return out;
}
