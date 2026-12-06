import { D, Decimal, str2 } from "./audit/money";
import { normalizeVendor, parseISO } from "./audit/normalize";
import type { BankTx } from "./payments/match";
import type { Invoice, QuoteTerms } from "./types";

export interface ContractGap { kind: "price" | "cap" | "cycle" | "discount-expired"; text: string; amount: string }
export interface Reconciliation { invoice: Invoice; gaps: ContractGap[]; contractGap: string; debit?: BankTx; debitGap: string | null; note?: string }

const CYCLE_DAYS = { monthly: 25, quarterly: 80, annual: 350 } as const;
const day = (d: string) => Math.round((parseISO(d) ?? 0) / 86_400_000);

/** One keyword per line: "keyword, agreed unit price[, max quantity]". */
export function parsePriceLines(text: string): { prices: QuoteTerms["prices"]; error?: string } {
  const prices: QuoteTerms["prices"] = [];
  for (const raw of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const [match, unitPrice, maxQuantity, ...extra] = raw.split(/[;|\t]|,\s+/).map((s) => s.trim().replace(",", "."));
    const ok = (v: string) => /^\d{1,9}(\.\d{1,6})?$/.test(v);
    if (!match || !unitPrice || !ok(unitPrice) || (maxQuantity && !ok(maxQuantity)) || extra.length) return { prices: [], error: `Could not read "${raw.slice(0, 60)}". Use: keyword, price, max quantity.` };
    prices.push({ match: match.slice(0, 120), unitPrice, ...(maxQuantity ? { maxQuantity } : {}) });
  }
  return prices.length > 50 ? { prices: [], error: "Keep it to 50 price lines." } : { prices };
}

function contractGaps(i: Invoice, t: QuoteTerms, earlier: Invoice[]): ContractGap[] {
  const gaps: ContractGap[] = [];
  const live = !t.discountEnds || i.date <= t.discountEnds;
  const factor = t.discountPct && live ? D(100).minus(t.discountPct).div(100) : D(1);
  const used = new Map<string, Decimal>();
  // A discount already taken on the invoice lowers what each unit really cost: compare that, not the list price, with the discounted agreed price.
  const itemSum = i.lineItems.reduce((a, l) => a.plus(D(l.total)), D(0));
  const taken = factor.lt(1) && D(i.discounts).gt(0) && itemSum.gt(0) ? Decimal.max(D(1).minus(D(i.discounts).div(itemSum)), 0) : D(1);
  for (const l of i.lineItems) {
    const p = t.prices.find((x) => l.description.toLowerCase().includes(x.match.toLowerCase()));
    if (!p) continue;
    const agreed = D(p.unitPrice).times(factor);
    const before = used.get(p.match) ?? D(0), qty = D(l.quantity);
    used.set(p.match, before.plus(qty));
    // Quantity within the cap is priced at the agreed rate; anything above it is reported separately.
    const room = p.maxQuantity ? Decimal.max(D(p.maxQuantity).minus(before), 0) : qty;
    const within = Decimal.min(qty, room), over = qty.minus(within);
    const price = D(l.unitPrice).times(taken).minus(agreed).times(within);
    if (D(str2(price)).gt(0)) gaps.push({ kind: "price", amount: str2(price), text: `${l.description}: billed ${l.unitPrice} per unit, agreed ${agreed.toString()} on ${within.toString()}` });
    if (over.gt(0)) gaps.push({ kind: "cap", amount: str2(over.times(l.unitPrice)), text: `${l.description}: ${over.toString()} units above the cap of ${p.maxQuantity}` });
  }
  if (t.discountPct && !live) gaps.push({ kind: "discount-expired", amount: "0.00", text: `The ${t.discountPct}% discount ended ${t.discountEnds}; list prices apply` });
  if (t.cycle) {
    const prev = earlier.find((e) => day(i.date) - day(e.date) < CYCLE_DAYS[t.cycle!]);
    if (prev) gaps.push({ kind: "cycle", amount: "0.00", text: `Billed again ${day(i.date) - day(prev.date)} days after ${prev.number}; the terms say ${t.cycle}` });
  }
  return gaps;
}

/**
 * Contract to bill to bank debit. A debit is paired only when it names the vendor and falls near the bill's dates; each debit is used once,
 * exact amounts first. Pairing is a suggestion to check, not proof of what the debit paid.
 */
export function reconcile(invoices: Invoice[], terms: QuoteTerms | undefined, debits: BankTx[]): Reconciliation[] {
  const bills = invoices.filter((i) => !i.isCredit).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const candidates = (i: Invoice) => {
    const words = normalizeVendor(i.vendorName).split(" ").filter((w) => w.length > 1);
    const due = parseISO(i.dueDate) === null ? i.date : i.dueDate;
    return debits.filter((d) => {
      const text = ` ${d.description.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
      return words.length > 0 && text.includes(` ${words[0]} `) && (!d.currency || d.currency === i.currency) && day(d.date) >= day(i.date) - 5 && day(d.date) <= day(due) + 45;
    });
  };
  const taken = new Set<BankTx>(), paired = new Map<string, BankTx>();
  for (const exact of [true, false]) {
    for (const i of bills) {
      if (paired.has(i.id)) continue;
      const free = candidates(i).filter((d) => !taken.has(d) && (exact ? D(d.amount).eq(i.total) : D(d.amount).gte(D(i.total).div(2)) && D(d.amount).lte(D(i.total).times(2))));
      const best = free.sort((a, b) => D(a.amount).minus(i.total).abs().cmp(D(b.amount).minus(i.total).abs()) || a.date.localeCompare(b.date))[0];
      // A debit less than half or more than double the bill is more likely something else, so it is filtered out above.
      if (best) { taken.add(best); paired.set(i.id, best); }
    }
  }
  return bills.map((i, n) => {
    const applies = terms && terms.currency === i.currency;
    const gaps = applies ? contractGaps(i, terms, bills.slice(0, n).reverse()) : [];
    const debit = paired.get(i.id);
    return {
      invoice: i, gaps, debit,
      contractGap: str2(gaps.reduce((a, g) => a.plus(g.amount), D(0))),
      debitGap: debit ? str2(D(debit.amount).minus(i.total)) : null,
      ...(terms && !applies ? { note: `Terms are in ${terms.currency}; this bill is in ${i.currency}, so prices were not compared.` } : {}),
    };
  });
}
