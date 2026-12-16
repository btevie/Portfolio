/**
 * Statement balance and unapplied-credit checks. Pure and deterministic: every amount is an integer count of minor units (BigInt),
 * so nothing is ever rounded twice. Nothing is saved or changed here; findings are suggestions for a person to check.
 *
 *  1. Opening + charges - payments - credits must equal the closing balance the statement prints.
 *  2. This statement's opening balance must equal the closing balance of the previous statement from the same vendor.
 *  3. A credit balance printed on the statement (closing below zero) is money the vendor owes you.
 *  4. Charges on the statement that match none of your saved bills are listed as missing from your records.
 */
import { currencyDigits, fromMinor, toMinor } from "../engine/minor";
import type { Invoice } from "../types";
import { make, type ReconFinding } from "./common";
import { reconcileStatement, type Statement } from "./reconcile";

const HIGH_UNITS = BigInt(50); // a gap of 50 whole currency units or more is a high-severity finding
const abs = (n: bigint) => (n < BigInt(0) ? -n : n);
const ZERO = BigInt(0);

/** Opening + charges - payments - credits, in minor units. */
export function movement(st: Statement): bigint {
  let sum = ZERO;
  for (const l of st.lines) { const v = toMinor(l.amount, st.currency); sum += l.kind === "charge" ? v : -v; }
  return sum;
}

const firstDay = (st: Statement) => st.lines.map((l) => l.date).sort()[0] ?? "";
const lastDay = (st: Statement) => st.lines.map((l) => l.date).sort().at(-1) ?? "";
const sev = (diff: bigint, cur: string): "high" | "medium" => (abs(diff) >= HIGH_UNITS * BigInt(10) ** BigInt(currencyDigits(cur)) ? "high" : "medium");

export function statementIntegrity(st: Statement, invoices: Invoice[], all: Statement[] = [st], opt: { missing?: boolean } = {}): ReconFinding[] {
  const out: ReconFinding[] = [], cur = st.currency;
  const m = (n: bigint) => fromMinor(n, cur);
  const head = { id: "", vendorId: st.vendorId, vendorName: invoices.find((i) => i.vendorId === st.vendorId)?.vendorName ?? "", date: lastDay(st) || firstDay(st), currency: cur };
  const src = `Statement "${st.label}"`;
  const hasO = st.opening !== undefined, hasC = st.closing !== undefined;

  if (hasO && hasC) {
    const expected = toMinor(st.opening!, cur) + movement(st), printed = toMinor(st.closing!, cur), diff = printed - expected;
    if (diff !== ZERO) out.push(make(head, { key: `${st.id}:break`, kind: "balance_break", severity: sev(diff, cur),
      title: `Statement does not add up: ${st.label}`,
      detail: `Opening ${m(toMinor(st.opening!, cur))} plus the rows comes to ${m(expected)}, but the statement prints a closing balance of ${m(printed)}. The difference is ${m(abs(diff))}${diff > ZERO ? ": the vendor shows more owed than its own rows support" : ": the vendor shows less owed than its rows support, or a row is missing"}.`,
      expected: m(expected), actual: m(printed), amount: diff > ZERO ? m(diff) : "0.00",
      evidence: [`${src}: opening ${st.opening}, closing ${st.closing}`, `${st.lines.length} rows, net movement ${m(movement(st))}`],
      uncertainty: "A row cut off when copying, a fee not listed as a row, or a different cut-off day would explain this." }));
  }

  // The statement before this one (same vendor and currency, earlier period) must close where this one opens.
  if (hasO) {
    const prev = all.filter((s) => s.id !== st.id && s.vendorId === st.vendorId && s.currency === cur && s.closing !== undefined && lastDay(s) && lastDay(s) < firstDay(st)).sort((a, b) => lastDay(b).localeCompare(lastDay(a)))[0];
    if (prev) {
      const diff = toMinor(st.opening!, cur) - toMinor(prev.closing!, cur);
      if (diff !== ZERO) out.push(make(head, { key: `${st.id}:gap:${prev.id}`, kind: "balance_gap", severity: sev(diff, cur),
        title: `Opening balance does not continue from the last statement: ${st.label}`,
        detail: `"${prev.label}" closed at ${m(toMinor(prev.closing!, cur))} but "${st.label}" opens at ${m(toMinor(st.opening!, cur))}. ${m(abs(diff))} appeared or vanished between the two.`,
        expected: m(toMinor(prev.closing!, cur)), actual: m(toMinor(st.opening!, cur)), amount: diff > ZERO ? m(diff) : "0.00",
        evidence: [`${src}: opening ${st.opening}`, `Statement "${prev.label}": closing ${prev.closing}`],
        uncertainty: "A statement between the two that you have not saved here would explain the gap." }));
    }
  }

  // A negative closing balance is a credit the vendor still holds for you.
  if (hasC) {
    const c = toMinor(st.closing!, cur);
    if (c < ZERO) out.push(make(head, { key: `${st.id}:credit`, kind: "unapplied_credit", severity: "medium",
      title: `Credit balance still on the statement: ${st.label}`,
      detail: `The statement closes at -${m(-c)}: the vendor holds ${m(-c)} in your favour. Ask for it to be applied to the next bill or refunded.`,
      expected: "0.00", actual: `-${m(-c)}`, amount: m(-c), evidence: [`${src}: closing ${st.closing}`],
      uncertainty: "It may be applied automatically to the next invoice; check the following statement." }));
  }

  // Charges the vendor lists that are not in your records (the reference match and the amount match are the same ones the main reconciliation uses).
  if (opt.missing !== false) out.push(...reconcileStatement(st, invoices).filter((f) => f.kind === "orphan_charge"));
  return out;
}

/** Every saved statement, with the chain check across them. */
/** `missing: false` leaves out the missing-charge list, for a caller that already runs the main reconciliation (which also honours saved groups). */
export const statementsIntegrity = (statements: Statement[], invoices: Invoice[], opt: { missing?: boolean } = {}): ReconFinding[] => statements.flatMap((s) => statementIntegrity(s, invoices, statements, opt));
