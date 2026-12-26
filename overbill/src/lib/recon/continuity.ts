/**
 * What one saved bill says about the one before it, and what a provider statement asks against what the insurer said. Reads only the
 * records already saved on this device. Every finding is a question to check: no money is claimed, and nothing is saved or changed.
 * (Statement-to-statement balances are in ./statement-integrity; a credit note unused on the next bill is in ../audit/tactics.)
 */
import { normalizeInvoiceNumber } from "../audit/normalize";
import { fromMinor, toMinor } from "../engine/minor";
import type { AppState, Invoice } from "../types";
import { make, money, type ReconFinding } from "./common";
import type { Statement } from "./reconcile";

const ZERO = BigInt(0);
const PLAIN = /^-?\d{1,12}(\.\d{1,6})?$/;

/** Each bill's printed "previous balance" against what the bill before it left owing. */
export function balanceForwardChecks(invoices: readonly Invoice[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  const chains = new Map<string, Invoice[]>();
  for (const i of invoices) if (!i.voided && !i.isCredit && i.date) chains.set(`${i.vendorId}|${i.currency}`, [...(chains.get(`${i.vendorId}|${i.currency}`) ?? []), i]);
  for (const chain of chains.values()) {
    chain.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    for (let n = 1; n < chain.length; n++) {
      const prev = chain[n - 1], bill = chain[n], cur = bill.currency;
      if (prev.date === bill.date || !PLAIN.test(prev.total)) continue;
      const m = (v: string | undefined) => (v && PLAIN.test(v) ? toMinor(v, cur) : null);
      const carried = m(bill.priorBalance), paidNow = m(bill.priorPayments) ?? ZERO, left = m(prev.priorBalance), own = toMinor(prev.total, cur);
      const say = (n: bigint) => money(fromMinor(n, cur), cur);
      const base = { currency: cur, amount: "0.00", evidence: [`Bill ${prev.number} of ${prev.date}: ${say(own)}`, `Bill ${bill.number} of ${bill.date}: previous balance ${carried === null ? "not printed" : say(carried)}, payments ${say(paidNow)}`] };
      // A credit the last bill left with the vendor should show on this one.
      if (left !== null && own + left < ZERO && (carried === null || carried >= ZERO)) {
        out.push(make(bill, { ...base, key: `credit-carry:${prev.id}`, kind: "unapplied_credit", severity: "medium", title: "A credit from the last bill is not carried over",
          detail: `Bill ${prev.number} left ${say(-(own + left))} in your favour, and bill ${bill.number} does not show it.`, expected: say(own + left), actual: carried === null ? "Not shown" : say(carried), uncertainty: "It may have been refunded to you, or applied on a bill not saved here." }));
        continue;
      }
      if (carried === null || carried === ZERO) continue;
      // What the vendor could fairly carry: the last bill alone or with what it carried itself, before or after the payments shown here.
      const fair = [own, ...(left === null ? [] : [own + left])].flatMap((v) => [v, v - paidNow, v + paidNow]);
      // Paid after this bill was printed: the vendor could not have known yet.
      const paid = prev.paymentStatus === "paid" && !(prev.paidOn && prev.paidOn >= bill.date) && paidNow === ZERO && carried > ZERO;
      if (!paid && fair.includes(carried)) continue;
      out.push(make(bill, { ...base, key: `chain:${prev.id}`, kind: "balance_gap", severity: paid ? "high" : "medium",
        title: paid ? "A balance is carried over from a bill you marked paid" : "The previous balance does not follow from the last bill",
        detail: paid ? `Bill ${prev.number} is marked paid, but bill ${bill.number} still carries ${say(carried)}.` : `Bill ${bill.number} carries ${say(carried)}; the last saved bill, ${prev.number}, was ${say(own)}.`,
        expected: paid ? say(ZERO) : say(own - paidNow), actual: say(carried), uncertainty: "A bill in between that is not saved here, or a payment that had not arrived, would explain it." }));
    }
  }
  return out;
}

/**
 * A provider's statement against what the insurer's statements, as you typed them, say you owe. Bill by bill where the statement's rows
 * carry the bill number; otherwise the closing balance against every open bill together.
 */
export function insurerDeltaChecks(state: Pick<AppState, "invoices" | "medicalBills">, statements: readonly Statement[]): ReconFinding[] {
  const out: ReconFinding[] = [];
  const latest = new Map<string, Statement>();
  const last = (s: Statement) => s.lines.map((l) => l.date).sort().at(-1) ?? "";
  for (const s of statements) { const k = `${s.vendorId}|${s.currency}`; if (!latest.has(k) || last(s) > last(latest.get(k)!)) latest.set(k, s); }
  for (const s of latest.values()) {
    const open = state.invoices.filter((i) => i.vendorId === s.vendorId && i.currency === s.currency && !i.voided && !i.isCredit && i.paymentStatus !== "paid");
    const figure = (i: Invoice) => { const v = state.medicalBills?.[i.id]?.patientResponsibility; return v && PLAIN.test(v) ? v : null; };
    const say = (n: bigint) => money(fromMinor(n, s.currency), s.currency);
    const uncertainty = "A visit on the statement that is not saved here, or an insurer statement not yet issued, would explain it.";
    const found = out.length;
    for (const i of open) {
      const share = figure(i), number = normalizeInvoiceNumber(i.number);
      if (share === null || !number) continue;
      // What the statement still asks for this one bill: its charges less what it shows as paid or credited.
      const rows = s.lines.filter((l) => normalizeInvoiceNumber(l.ref) === number && PLAIN.test(l.amount));
      const asked = rows.reduce((a, l) => a + (l.kind === "charge" ? toMinor(l.amount, s.currency) : -toMinor(l.amount, s.currency)), ZERO), insured = toMinor(share, s.currency);
      if (!rows.length || asked <= insured) continue;
      out.push(make(i, { key: `eob-delta:${s.id}:${i.id}`, kind: "insurer_delta", severity: "medium", amount: "0.00",
        title: "The provider statement asks for more than the insurer says you owe",
        detail: `Statement "${s.label}" still asks ${say(asked)} for bill ${i.number}. Your insurer's figure for it is ${say(insured)}, ${say(asked - insured)} less.`,
        expected: say(insured), actual: say(asked), evidence: [`Statement "${s.label}": ${rows.length} row${rows.length === 1 ? "" : "s"} for ${i.number}`, `Bill ${i.number}: insurer says ${share}`], uncertainty }));
    }
    // The whole balance only when every open bill has the insurer's figure: with one missing, the sum would be short and the gap false.
    if (out.length > found || !open.length || !open.every((i) => figure(i) !== null) || s.closing === undefined || !PLAIN.test(s.closing)) continue;
    const insured = open.reduce((a, i) => a + toMinor(figure(i)!, s.currency), ZERO), asked = toMinor(s.closing, s.currency);
    if (asked <= insured) continue;
    out.push(make(open[0], { key: `eob-delta:${s.id}`, kind: "insurer_delta", severity: "medium", amount: "0.00", date: last(s) || open[0].date,
      title: "The provider statement asks for more than the insurer says you owe",
      detail: `Statement "${s.label}" closes at ${say(asked)}. Your insurer's figures for the ${open.length} open bill${open.length === 1 ? "" : "s"} come to ${say(insured)}, ${say(asked - insured)} less.`,
      expected: say(insured), actual: say(asked), evidence: [`Statement "${s.label}": closing ${s.closing}`, ...open.map((i) => `Bill ${i.number}: insurer says ${figure(i)}`)], uncertainty }));
  }
  return out;
}

export const continuityChecks = (state: Pick<AppState, "invoices" | "medicalBills">, statements: readonly Statement[]): ReconFinding[] => [...balanceForwardChecks(state.invoices), ...insurerDeltaChecks(state, statements)];
