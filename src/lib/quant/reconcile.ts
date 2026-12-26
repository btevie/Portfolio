import { D, str2 } from "../audit/money";
import { normalizeInvoiceNumber, normalizeVendor, parseISO } from "../audit/normalize";
import { stripDescriptor, vendorAliasKeys } from "../audit/descriptor";
import type { BankTx } from "../payments/match";
import type { Invoice } from "../types";

export interface ReconcileIssue { kind: "overdebit" | "paid_but_open" | "unapplied_credit"; invoiceId: string; line: number; amount: string; why: string }
export interface OpenCredit { credit: Invoice; remaining: string }

const quotes = (memo: string, number: string) => {
  const target = normalizeInvoiceNumber(number);
  if (target.length < 3) return false;
  const t = memo.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return t.some((_, s) => [1, 2, 3, 4, 5].some((n) => s + n <= t.length && normalizeInvoiceNumber(t.slice(s, s + n).join("-")) === target));
};
/** Words that many companies share, so one of them alone does not identify a vendor. */
const GENERIC = new Set("bank business clinic cloud company consulting digital energy global group holding holdings insurance international logistics media labs hosting medical mobile office online power service services software solutions supplies supply systems telecom water".split(" "));
const names = (memo: string, vendor: string) => {
  const m = normalizeVendor(stripDescriptor(memo)), keys = vendorAliasKeys(vendor), words = keys.flatMap((k) => k.split(/\s+/)).filter((w) => w.length >= 4);
  const own = words.filter((w) => !GENERIC.has(w));
  const tokens = m.split(/\s+/), all = keys.join(" ");
  // "ACME LOGISTICS" is not "Acme Labs": the matched word must not run straight into a business word the vendor's name lacks.
  const hit = (w: string) => tokens.some((t, n) => t.includes(w) && !(GENERIC.has(tokens[n + 1] ?? "") && !all.includes(tokens[n + 1])));
  return own.length ? own.some(hit) : words.length > 0 && words.every((w) => m.includes(w));
};

/** Bank debits against bills. Only matches a payment that names both the vendor and exactly one invoice number; never guesses. */
export function reconcile(txs: BankTx[], invoices: Invoice[], credits: OpenCredit[] = []): ReconcileIssue[] {
  const bills = invoices.filter((i) => !i.isCredit && !i.voided && i.extraction !== "mock");
  const out: ReconcileIssue[] = [];
  const used = new Set<string>();
  const paidTo = new Map<string, { bill: Invoice; debits: BankTx[] }>();
  for (const t of [...txs].sort((a, b) => a.date.localeCompare(b.date))) {
    const hits = bills.filter((i) => (!t.currency || t.currency === i.currency) && quotes(t.description, i.number) && names(t.description, i.vendorName));
    if (hits.length !== 1) continue;
    const g = paidTo.get(hits[0].id) ?? { bill: hits[0], debits: [] };
    g.debits.push(t); paidTo.set(hits[0].id, g);
  }
  // Part debits against one bill are added up before anything is judged.
  for (const { bill, debits } of paidTo.values()) {
    const sum = debits.reduce((a, t) => a.plus(D(t.amount)), D(0)), diff = sum.minus(D(bill.total));
    const last = debits[debits.length - 1], base = { invoiceId: bill.id, line: last.line };
    const what = debits.length === 1 ? `${last.amount} was debited on ${last.date}` : `${debits.length} debits totalling ${str2(sum)} (the last on ${last.date}) were taken`;
    if (diff.gt("0.01")) out.push({ ...base, kind: "overdebit", amount: str2(diff), why: `${what} for invoice ${bill.number}, which totals ${bill.total}.` });
    if (diff.gte("-0.01") && bill.paymentStatus !== "paid") out.push({ ...base, kind: "paid_but_open", amount: str2(D(bill.total)), why: `Debits up to ${last.date} cover invoice ${bill.number}, but it is not marked paid. Don't pay it again.` });
    if (diff.abs().gt("0.01")) continue;
    // Paid in full although the same vendor already owed a credit when this bill was issued.
    const c = credits.find((x) => !used.has(x.credit.id) && x.credit.vendorId === bill.vendorId && x.credit.currency === bill.currency && D(x.remaining).gt(0) && (parseISO(x.credit.date) ?? Infinity) <= (parseISO(bill.date) ?? -Infinity));
    if (!c) continue;
    used.add(c.credit.id);
    const amount = D(c.remaining).lt(D(bill.total)) ? D(c.remaining) : D(bill.total);
    out.push({ ...base, kind: "unapplied_credit", amount: str2(amount), why: `Invoice ${bill.number} was paid in full while credit ${c.credit.number} (${c.remaining} outstanding) had not been applied.` });
  }
  return out;
}
