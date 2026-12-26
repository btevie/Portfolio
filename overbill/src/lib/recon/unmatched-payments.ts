/**
 * Unmatched and misapplied payment cues. A payment on a vendor statement is checked against your open bills by reference and by exact amount,
 * and a bill you marked paid is checked against the statement. Integer minor units throughout (BigInt). These are cues for a person to
 * chase early (a credit parked on the wrong invoice, a payment the vendor did not post): nothing is moved or marked automatically.
 */
import { normalizeInvoiceNumber, parseISO } from "../audit/normalize";
import { fromMinor, toMinor } from "../engine/minor";
import { isSimulated } from "../evidence";
import { SETTLEMENT_LAG_DAYS } from "../timing";
import type { Invoice } from "../types";
import { addDays, make, type ReconFinding } from "./common";
import type { Statement, StatementLine } from "./reconcile";

const ZERO = BigInt(0);

/** What is still to be paid on a bill, in minor units: the total less any part payment, never below zero. */
export function openMinor(i: Invoice): bigint {
  if (i.paymentStatus === "paid") return ZERO;
  const left = toMinor(i.total, i.currency) - (i.paidAmount ? toMinor(i.paidAmount, i.currency) : ZERO);
  return left > ZERO ? left : ZERO;
}

const live = (i: Invoice) => !i.isCredit && !isSimulated(i);

export function unmatchedPayments(statements: Statement[], invoices: Invoice[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  for (const st of statements) {
    const cur = st.currency, m = (n: bigint) => fromMinor(n, cur);
    const bills = invoices.filter((i) => live(i) && i.vendorId === st.vendorId && i.currency === cur);
    const open = bills.filter((i) => !i.voided && openMinor(i) > ZERO);
    const head = { id: "", vendorId: st.vendorId, vendorName: bills[0]?.vendorName ?? "", date: "", currency: cur };
    const byRef = (ref: string) => { const k = normalizeInvoiceNumber(ref); return k ? bills.find((i) => normalizeInvoiceNumber(i.number) === k) : undefined; };
    const src = (l: StatementLine) => `Statement "${st.label}": ${l.date} ${l.ref || "no reference"} ${l.description} -${l.amount}`;
    const payments = st.lines.filter((l) => l.kind === "payment");
    const taken = new Set<string>(); // an open bill is offered as the likely target of one payment only

    for (const l of payments) {
      const amt = toMinor(l.amount, cur), target = byRef(l.ref);
      const sameAmount = () => open.filter((i) => i.id !== target?.id && !taken.has(i.id) && openMinor(i) === amt);
      if (target?.voided) {
        out.push(make({ ...head, id: target.id, date: l.date }, { key: `${st.id}:${l.id}:void`, kind: "payment_misapplied", severity: "high", title: `Payment applied to a cancelled bill: ${target.number}`,
          detail: `${m(amt)} was applied to ${target.number}, which you have voided. That money is owed back to you or belongs on another bill.`, expected: "A payment on an open bill", actual: `${m(amt)} on a voided bill`, amount: m(amt), evidence: [src(l), `Bill ${target.number} voided ${target.voided.on}`], uncertainty: "The vendor may have re-issued the bill under a new number." }));
        continue;
      }
      if (target && openMinor(target) === amt) { taken.add(target.id); continue; } // reference and amount agree
      if (target && openMinor(target) === ZERO) continue; // already settled: the main reconciliation reports an overpayment
      if (target) {
        // The reference names one bill but the amount fits a different open one: the likeliest sign of a misapplied payment.
        const alt = sameAmount();
        if (alt.length) out.push(make({ ...head, id: target.id, date: l.date }, { key: `${st.id}:${l.id}:misapplied`, kind: "payment_misapplied", severity: "high", title: `Payment may sit on the wrong bill: ${target.number}`,
          detail: `The reference says ${target.number} (${m(openMinor(target))} open) but ${m(amt)} is exactly what ${alt.map((i) => i.number).join(" or ")} ${alt.length > 1 ? "each owe" : "owes"}.`, expected: m(openMinor(target)), actual: m(amt), amount: m(amt),
          evidence: [src(l), ...alt.map((i) => `Open bill ${i.number}: ${m(openMinor(i))}`)], uncertainty: "A part payment that happens to equal another bill would look the same." }));
        continue; // a partial payment against the named bill with no better fit is ordinary
      }
      const alt = sameAmount();
      if (alt.length) { for (const a of alt.slice(0, 1)) taken.add(a.id);
        out.push(make({ ...head, id: alt[0].id, date: l.date }, { key: `${st.id}:${l.id}:noref`, kind: "payment_unmatched", severity: "medium", title: `Payment with ${l.ref ? "an unknown" : "no"} reference fits ${alt.map((i) => i.number).join(" or ")}`,
          detail: `${m(amt)} on ${l.date} ${l.ref ? `names "${l.ref}", which is not one of your bills` : "has no reference"}, but exactly matches ${alt.length > 1 ? `${alt.length} open bills` : `the open bill ${alt[0].number}`}. Ask the vendor to apply it, then mark the bill paid.`, expected: "A reference that names the bill", actual: l.ref || "No reference", amount: m(amt),
          evidence: [src(l), ...alt.map((i) => `Open bill ${i.number}: ${m(openMinor(i))}`)], uncertainty: "The same amount may belong to a different bill, or to an invoice you have not saved." }));
        continue; }
      // The payment you already recorded against a bill you marked paid is the expected one, not a stray.
      if (bills.some((b) => !b.voided && b.paymentStatus === "paid" && toMinor(b.total, cur) === amt)) continue;
      out.push(make({ ...head, date: l.date }, { key: `${st.id}:${l.id}:orphan`, kind: "payment_unmatched", severity: amt >= BigInt(5000) ? "high" : "medium", title: `Payment matches no open bill: ${l.description || l.ref || m(amt)}`,
        detail: `${m(amt)} on ${l.date} ${l.ref ? `names "${l.ref}"` : "has no reference"} and equals no open bill. It may be a payment for a bill you have not saved, a duplicate, or a credit parked on the account.`, expected: "An open bill for this payment", actual: m(amt), amount: m(amt),
        evidence: [src(l), `${open.length} open bill${open.length === 1 ? "" : "s"} from this vendor`], uncertainty: "The bill may simply not be saved here yet." }));
    }

    // The other direction: a bill marked paid inside the statement period for which the vendor shows no payment at all.
    const days = st.lines.map((l) => l.date).sort(), from = days[0], to = days.at(-1);
    if (from && to) for (const b of bills) {
      if (b.voided || b.paymentStatus !== "paid" || !b.paidOn || parseISO(b.paidOn) === null || b.paidOn < from || b.paidOn > to || b.paidOn >= addDays(to, -SETTLEMENT_LAG_DAYS)) continue;
      const total = toMinor(b.total, cur), k = normalizeInvoiceNumber(b.number);
      if (payments.some((l) => (k && normalizeInvoiceNumber(l.ref) === k) || toMinor(l.amount, cur) === total)) continue;
      out.push(make({ ...head, id: b.id, date: b.paidOn }, { key: `${st.id}:${b.id}:unseen`, kind: "payment_unmatched", severity: "high", title: `Marked paid, but the vendor shows no payment: ${b.number}`,
        detail: `You recorded ${m(total)} paid on ${b.paidOn}. The statement (${from} to ${to}) lists no payment with that reference or amount, and the date is outside the ${SETTLEMENT_LAG_DAYS}-day posting window. Check it left your account and ask the vendor to apply it.`, expected: m(total), actual: "No payment on the statement", amount: m(total),
        evidence: [`Bill ${b.number}: paid ${b.paidOn}`, `Statement "${st.label}" runs ${from} to ${to}`], uncertainty: "A payment sent to a different account, or one that posts on the next statement, would look the same." }));
    }
  }
  return out;
}
