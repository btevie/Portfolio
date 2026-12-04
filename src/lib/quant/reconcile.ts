import { D, str2 } from "../audit/money";
import { normalizeInvoiceNumber, normalizeVendor, parseISO } from "../audit/normalize";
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
const names = (memo: string, vendor: string) => { const m = normalizeVendor(memo); return normalizeVendor(vendor).split(/\s+/).some((w) => w.length >= 4 && m.includes(w)); };

/** Bank debits against bills. Only matches a payment that names both the vendor and exactly one invoice number; never guesses. */
export function reconcile(txs: BankTx[], invoices: Invoice[], credits: OpenCredit[] = []): ReconcileIssue[] {
  const bills = invoices.filter((i) => !i.isCredit && i.extraction !== "mock");
  const out: ReconcileIssue[] = [];
  const used = new Set<string>();
  for (const t of [...txs].sort((a, b) => a.date.localeCompare(b.date))) {
    const hits = bills.filter((i) => quotes(t.description, i.number) && names(t.description, i.vendorName));
    if (hits.length !== 1) continue;
    const bill = hits[0], diff = D(t.amount).minus(D(bill.total)), base = { invoiceId: bill.id, line: t.line };
    if (diff.gt("0.01")) out.push({ ...base, kind: "overdebit", amount: str2(diff), why: `${t.amount} was debited on ${t.date} for invoice ${bill.number}, which totals ${bill.total}.` });
    if (diff.gte("-0.01") && bill.paymentStatus !== "paid") out.push({ ...base, kind: "paid_but_open", amount: str2(D(bill.total)), why: `A debit on ${t.date} covers invoice ${bill.number}, but it is not marked paid. Don't pay it again.` });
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
