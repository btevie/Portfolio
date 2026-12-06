/**
 * A double-entry journal of what the books can safely take: bills with nothing left to check, credit notes, and refunds the
 * person recorded as received. All arithmetic is in decimals; every entry balances to the cent.
 */
import { D, Decimal } from "./audit/money";
import { safeCsvRow } from "./csv-safe";
import { allCreditPositions } from "./credits";
import { isOpen, type Audits } from "./data/selectors";
import { isTaxInclusive } from "./audit/rules/util";
import { isSimulated } from "./evidence";
import { caseFigures, eventDay } from "./recovery";
import { effectiveTax, TAX_CATEGORIES, taxLabel } from "./tax-categories";
import type { AppState, Invoice, TaxCategory } from "./types";

export const ACCOUNTS = { payable: "Accounts payable", vat: "VAT receivable", bank: "Bank", recovered: "Expense recoveries", uncategorised: "Expenses: uncategorised" } as const;
export interface JournalLine { date: string; entry: string; type: "invoice" | "credit_note" | "refund"; reference: string; vendor: string; account: string; category: string; memo: string; currency: string; debit: string; credit: string }
export interface Skipped { reference: string; reason: string }

/** Splits `total` across weights in whole minor units; the leftover units go to the largest remainders, so the parts always add up. */
export function allocate(total: Decimal, weights: Decimal[], places = 2): Decimal[] {
  const sum = weights.reduce((a, b) => a.plus(b), D(0));
  if (!weights.length || sum.isZero()) return weights.map((_, i) => (i === 0 ? total : D(0)));
  const unit = D(10).pow(places);
  const target = total.times(unit).toDecimalPlaces(0);
  const exact = weights.map((w) => target.times(w).div(sum));
  const out = exact.map((e) => e.floor());
  let left = target.minus(out.reduce((a, b) => a.plus(b), D(0))).toNumber();
  const order = exact.map((e, i) => [e.minus(out[i]), i] as const).sort((a, b) => b[0].comparedTo(a[0]) || a[1] - b[1]);
  for (let i = 0; left > 0; i++, left--) out[order[i % order.length][1]] = out[order[i % order.length][1]].plus(1);
  return out.map((v) => v.div(unit));
}

const placesOf = (...v: string[]) => Math.max(2, ...v.map((s) => D(s).decimalPlaces()));
/** A refund is the same one only when vendor, currency, amount and the stated reference all agree. */
const refundKey = (vendorId: string, currency: string, amount: string, reference: string | undefined): string | null => (reference?.trim() ? `${vendorId}|${currency}|${D(amount).toFixed(2)}|${reference.trim().toLowerCase()}` : null);
const accountFor = (c: TaxCategory | undefined) => TAX_CATEGORIES.find((x) => x.value === c)?.account ?? ACCOUNTS.uncategorised;

/** The expense (and VAT) split of one document: signed amounts that add up to its total. */
function split(state: AppState, inv: Invoice) {
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  const total = D(inv.total), tax = D(inv.taxAmount), places = placesOf(inv.total, inv.taxAmount);
  const lines = inv.lineItems.some((l) => !D(l.total).isZero()) ? inv.lineItems : [];
  const net = total.minus(tax);
  const weights = lines.map((l) => D(l.total));
  const rated = lines.map((l) => D(l.total).times(D(l.taxRate ?? inv.taxRate ?? "0")));
  // Tax-inclusive lines: each line's tax sits inside its price, so net and tax are weighted by line, not by gross alone.
  const inclusive = lines.length > 0 && !tax.isZero() && rated.some((r) => !r.isZero()) && isTaxInclusive(inv, D("0.01"));
  const taxInside = lines.map((l) => { const r = D(l.taxRate ?? inv.taxRate ?? "0"); return D(l.total).times(r).div(r.plus(100)); });
  const nets = lines.length ? allocate(net, inclusive ? weights.map((w, i) => w.minus(taxInside[i])) : weights, places) : [net];
  const taxes = lines.length ? allocate(tax, inclusive ? taxInside : rated.some((r) => !r.isZero()) ? rated : weights, places) : [tax];
  const parts = new Map<string, { account: string; category: string; amount: Decimal }>();
  const add = (account: string, category: string, amount: Decimal) => {
    const k = `${account}|${category}`;
    parts.set(k, { account, category, amount: (parts.get(k)?.amount ?? D(0)).plus(amount) });
  };
  nets.forEach((n, i) => {
    const c = effectiveTax(inv, lines[i], vendor);
    if (c === "reclaimable_vat") { add(accountFor(c), taxLabel(c), n); add(ACCOUNTS.vat, taxLabel(c), taxes[i]); }
    else add(accountFor(c), taxLabel(c), n.plus(taxes[i]));
  });
  return { parts: [...parts.values()].filter((p) => !p.amount.isZero()), places };
}

export function buildJournal(state: AppState, audits: Audits, opts: { includeMedical?: boolean } = {}): { lines: JournalLine[]; entries: number; skipped: Skipped[] } {
  const lines: JournalLine[] = [];
  const skipped: Skipped[] = [];
  let entries = 0;
  /** `legs`: positive is a debit, negative a credit. */
  const post = (head: Pick<JournalLine, "date" | "type" | "reference" | "vendor" | "currency">, places: number, legs: { account: string; category: string; memo: string; amount: Decimal }[]) => {
    const real = legs.filter((l) => !l.amount.isZero());
    if (!real.length) return;
    if (!real.reduce((a, l) => a.plus(l.amount), D(0)).isZero()) { skipped.push({ reference: head.reference, reason: "Entry did not balance" }); return; }
    const entry = `J${String(++entries).padStart(5, "0")}`;
    for (const l of real) lines.push({ ...head, entry, account: l.account, category: l.category, memo: l.memo, debit: l.amount.gt(0) ? l.amount.toFixed(places) : "", credit: l.amount.lt(0) ? l.amount.neg().toFixed(places) : "" });
  };
  const hidden = (inv: Invoice | undefined) => !!inv?.medical && !opts.includeMedical;
  for (const inv of [...state.invoices].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)) {
    const reference = inv.number;
    if (isSimulated(inv)) continue;
    if (hidden(inv)) { skipped.push({ reference, reason: "Medical bill (not included)" }); continue; }
    if (!inv.isCredit && inv.lineItems.some((l) => l.action === "hold" || l.action === "dispute")) { skipped.push({ reference, reason: "A line is held or disputed: not booked yet" }); continue; }
    if (!inv.isCredit && (audits[inv.id]?.findings ?? []).some((f) => !f.informational && isOpen(state, f, audits))) { skipped.push({ reference, reason: "Open findings: not reconciled yet" }); continue; }
    const { parts, places } = split(state, inv);
    const sign = inv.isCredit ? -1 : 1;
    const memo = inv.isCredit ? "Credit note" : "Invoice";
    post({ date: inv.date, type: inv.isCredit ? "credit_note" : "invoice", reference, vendor: inv.vendorName, currency: inv.currency }, places, [
      ...parts.map((p) => ({ account: p.account, category: p.category, memo, amount: p.amount.times(sign) })),
      { account: ACCOUNTS.payable, category: "", memo, amount: D(inv.total).times(-sign) },
    ]);
  }
  const refunded = new Set<string>();
  for (const p of allCreditPositions(state)) {
    if (isSimulated(p.credit) || hidden(p.credit)) continue;
    for (const e of p.live) {
      if (e.kind !== "refunded" || !e.amount || !e.date) continue;
      const key = refundKey(p.credit.vendorId, p.credit.currency, e.amount, e.reference);
      if (key) refunded.add(key);
      const memo = `Refund received, ref ${e.reference ?? ""}`;
      post({ date: e.date, type: "refund", reference: p.credit.number, vendor: p.credit.vendorName, currency: p.credit.currency }, placesOf(e.amount), [
        { account: ACCOUNTS.bank, category: "", memo, amount: D(e.amount) }, { account: ACCOUNTS.payable, category: "", memo, amount: D(e.amount).neg() },
      ]);
    }
  }
  for (const r of state.recovery) {
    const received = caseFigures(r).received;
    if (!received.gt(0)) continue;
    const inv = state.invoices.find((i) => i.id === r.invoiceId);
    if ((inv && isSimulated(inv)) || hidden(inv)) continue;
    const fallback = (r.events ?? []).filter((e) => e.kind === "received").map(eventDay).sort().pop() ?? r.updatedAt.slice(0, 10);
    const category = inv ? taxLabel(effectiveTax(inv, undefined, state.vendors.find((v) => v.id === r.vendorId))) : "";
    const memo = `Refund on case: ${r.title}`;
    const book = (date: string, amount: Decimal) => post({ date, type: "refund", reference: inv?.number ?? r.id, vendor: r.vendorName, currency: r.currency }, placesOf(amount.toString()), [
      { account: ACCOUNTS.bank, category: "", memo, amount }, { account: ACCOUNTS.recovered, category, memo, amount: amount.neg() },
    ]);
    // Each receipt is booked on its own date, so a later receipt never moves an earlier one into another period.
    const dated = (r.events ?? []).filter((e) => e.kind === "received" && e.amount && D(e.amount).gt(0));
    const datedSum = dated.reduce((a, e) => a.plus(D(e.amount!)), D(0));
    if (!dated.length || datedSum.gt(received)) {
      // No dated receipts, or a correction lowered the total below them: one entry for what the case now says was received.
      const first = refundKey(r.vendorId, r.currency, received.toString(), (r.events ?? []).find((e) => e.kind === "received")?.reference);
      if (first && refunded.has(first)) { skipped.push({ reference: r.title, reason: "Same refund already booked from a credit note: check before adding" }); continue; }
      book(fallback, received);
      continue;
    }
    for (const e of dated) {
      const key = refundKey(r.vendorId, r.currency, e.amount!, e.reference);
      if (key && refunded.has(key)) { skipped.push({ reference: r.title, reason: "Same refund already booked from a credit note: check before adding" }); continue; }
      book(eventDay(e), D(e.amount!));
    }
    // Amounts that arrived before dated receipts were kept: booked no later than the first dated receipt, never on a later one's date.
    const rest = received.minus(datedSum);
    if (rest.gt(0)) { const first = dated.map(eventDay).sort()[0]; book(r.createdAt && r.createdAt < first ? r.createdAt : first, rest); }
  }
  return { lines, entries, skipped };
}

const HEAD = ["date", "entry", "type", "reference", "vendor", "account", "tax_category", "memo", "currency", "debit", "credit"];
export const journalCsv = (lines: JournalLine[]) => [HEAD, ...lines.map((l) => [l.date, l.entry, l.type, l.reference, l.vendor, l.account, l.category, l.memo, l.currency, l.debit, l.credit])].map(safeCsvRow).join("\n") + "\n";
