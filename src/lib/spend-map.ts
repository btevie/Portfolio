/** Where the money went: spend by vendor and category over a window of calendar months, next to the window before it. One currency at a time. */
import { D, Decimal, isValidDecimal, str2 } from "./audit/money";
import { normalizeDescription, parseISO } from "./audit/normalize";
import { creditedByInvoice, creditedForCopies, creditTargets } from "./credits";
import { safeCsvRow } from "./csv-safe";
import { dedupeCopies, headlineState } from "./data/selectors";
import { isSimulated } from "./evidence";
import type { AppState, Currency } from "./types";
import { vendorCategory } from "./vendor-category";

export type SpendBy = "vendor" | "category";
export interface SpendRow { key: string; name: string; total: string; bills: number; share: number; /** Same window before; null when history does not cover it. */ previous: string | null; change: string | null }
export interface WhyChanged { newVendors: string; goneVendors: string; billCount: string; billSize: string }
export interface SpendMap {
  currency: Currency; from: string; to: string; /** The window ends in the month still running. */ running: boolean;
  total: string; previous: string | null; change: string | null; changePct: number | null;
  bills: number; monthlyAverage: string; rows: SpendRow[];
  /** The change split four ways by vendor; the four always add up to `change`. Null when there is nothing to compare with. */
  why: WhyChanged | null;
  /** The largest changes, biggest first. Empty when there is nothing to compare with. */
  movers: SpendRow[];
}

type Input = Pick<AppState, "invoices" | "credits" | "vendors">;
const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const monthKey = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;

const ownState = (input: Input) => headlineState({ ...input, recovery: [] } as unknown as AppState);

/** Real bills once each, less matched credit notes. Once there is a bill of your own, the sample bills stop counting (the Home rule). */
function spent(input: Input, today: string) {
  const state = ownState(input);
  const real = state.invoices.filter((i) => !i.isCredit && !i.voided && !isSimulated(i) && parseISO(i.date) !== null && i.date.slice(0, 7) <= today.slice(0, 7));
  const credited = creditedByInvoice(state);
  return dedupeCopies(real).map(({ invoice, ids }) => ({ invoice, month: monthIndex(invoice.date), amount: D(invoice.total).minus(creditedForCopies(credited, ids, invoice.total)) }));
}

/** Currencies with spend, the one with the most bills first. */
export function spendCurrencies(state: Input, today: string): Currency[] {
  const n = new Map<Currency, number>();
  for (const b of spent(state, today)) n.set(b.invoice.currency, (n.get(b.invoice.currency) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

/** `months` 0 means everything. The window ends at the latest bill's month; a bill dated after this month is left out. */
export function spendMap(state: Input, currency: Currency, months: number, by: SpendBy, today: string): SpendMap | null {
  const all = spent(state, today).filter((b) => b.invoice.currency === currency);
  if (!all.length) return null;
  const end = Math.max(...all.map((b) => b.month)), first = Math.min(...all.map((b) => b.month));
  const start = months ? end - months + 1 : first;
  const now = all.filter((b) => b.month >= start);
  // Compared only when the history reaches back over the whole window before, so a short history never reads as a jump.
  const comparable = months > 0 && first <= start - months;
  const before = comparable ? all.filter((b) => b.month >= start - months && b.month < start) : [];

  const vendors = new Map(state.vendors.map((v) => [v.id, v]));
  const categories = new Map(state.vendors.map((v) => [v.id, vendorCategory(v, state.invoices)]));
  const keyOf = (b: (typeof all)[number]) => by === "vendor" ? b.invoice.vendorId : categories.get(b.invoice.vendorId) ?? "Other";
  const nameOf = (key: string, b: (typeof all)[number]) => by === "vendor" ? vendors.get(key)?.name ?? b.invoice.vendorName : key;
  const groups = new Map<string, { name: string; total: Decimal; previous: Decimal; bills: number }>();
  const add = (b: (typeof all)[number], current: boolean) => {
    const key = keyOf(b), g = groups.get(key) ?? { name: nameOf(key, b), total: D(0), previous: D(0), bills: 0 };
    if (current) { g.total = g.total.plus(b.amount); g.bills++; } else g.previous = g.previous.plus(b.amount);
    groups.set(key, g);
  };
  now.forEach((b) => add(b, true));
  before.forEach((b) => add(b, false));

  const sum = (l: typeof all) => l.reduce((t, b) => t.plus(b.amount), D(0));
  const why = () => {
    const per = new Map<string, { n: number; t: Decimal; was: number; wasT: Decimal }>();
    const at = (v: string) => per.get(v) ?? per.set(v, { n: 0, t: D(0), was: 0, wasT: D(0) }).get(v)!;
    for (const b of now) { const x = at(b.invoice.vendorId); x.n++; x.t = x.t.plus(b.amount); }
    for (const b of before) { const x = at(b.invoice.vendorId); x.was++; x.wasT = x.wasT.plus(b.amount); }
    let added = D(0), gone = D(0), count = D(0), size = D(0);
    for (const x of per.values()) {
      if (!x.was) added = added.plus(x.t);
      else if (!x.n) gone = gone.minus(x.wasT);
      else {
        // More or fewer bills at the old average; whatever is left of the change is the bills themselves being bigger or smaller.
        const byCount = x.wasT.div(x.was).times(x.n - x.was).toDecimalPlaces(2);
        count = count.plus(byCount); size = size.plus(x.t.minus(x.wasT).minus(byCount));
      }
    }
    return { newVendors: str2(added), goneVendors: str2(gone), billCount: str2(count), billSize: str2(size) };
  };
  const total = sum(now), previous = sum(before);
  const rows: SpendRow[] = [...groups].map(([key, g]) => ({
    key, name: g.name, total: str2(g.total), bills: g.bills, share: total.gt(0) ? g.total.div(total).toNumber() : 0,
    previous: comparable ? str2(g.previous) : null, change: comparable ? str2(g.total.minus(g.previous)) : null,
  })).sort((a, b) => Number(b.total) - Number(a.total) || a.name.localeCompare(b.name));

  return {
    currency, from: monthKey(start), to: monthKey(end), running: monthKey(end) === today.slice(0, 7),
    total: str2(total), previous: comparable ? str2(previous) : null, change: comparable ? str2(total.minus(previous)) : null,
    changePct: comparable && previous.gt(0) ? total.minus(previous).div(previous).times(100).toNumber() : null,
    bills: now.length, monthlyAverage: str2(total.div(end - start + 1)), rows, why: comparable ? why() : null,
    movers: comparable ? rows.filter((r) => Number(r.change) !== 0).sort((a, b) => Math.abs(Number(b.change)) - Math.abs(Number(a.change))).slice(0, 3) : [],
  };
}

export function spendMapCsv(map: SpendMap, by: SpendBy): string {
  return [safeCsvRow([by === "vendor" ? "Vendor" : "Category", "From", "To", "Currency", "Spent", "Bills", "Share %", "Period before", "Change"]),
    ...map.rows.map((r) => safeCsvRow([r.name, map.from, map.to, map.currency, r.total, r.bills, (r.share * 100).toFixed(1), r.previous, r.change]))].join("\r\n");
}

export interface Quarter { quarter: string; bills: number; billed: string; credited: string; spent: string; tax: string; fees: string; creditTax: string }

/** Per calendar quarter, newest first: what was billed, what credit notes took off, and the tax and fees printed on those bills. */
export function quarters(state: Input, currency: Currency, today: string): Quarter[] {
  const name = (date: string) => `${date.slice(0, 4)} Q${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`;
  const by = new Map<string, { bills: number; billed: Decimal; spent: Decimal; tax: Decimal; fees: Decimal; creditTax: Decimal }>();
  const at = (q: string) => by.get(q) ?? by.set(q, { bills: 0, billed: D(0), spent: D(0), tax: D(0), fees: D(0), creditTax: D(0) }).get(q)!;
  for (const { invoice: i, amount } of spent(state, today)) {
    if (i.currency !== currency) continue;
    const q = at(name(i.date));
    q.bills++; q.billed = q.billed.plus(D(i.total)); q.spent = q.spent.plus(amount); q.tax = q.tax.plus(D(i.taxAmount || 0)); q.fees = q.fees.plus(D(i.fees || 0));
  }
  // A credit note's own tax is listed in the quarter it is dated, so tax can be netted by hand.
  const matched = creditTargets(state);
  for (const c of state.invoices) {
    if (!c.isCredit || c.currency !== currency || !matched.has(c.id) || parseISO(c.date) === null) continue;
    if (D(c.taxAmount || 0).isZero()) continue;
    const q = at(name(c.date));
    q.creditTax = q.creditTax.plus(D(c.taxAmount || 0).abs());
  }
  return [...by].sort((a, b) => b[0].localeCompare(a[0])).map(([quarter, q]) => ({
    quarter, bills: q.bills, billed: str2(q.billed), credited: str2(q.billed.minus(q.spent)), spent: str2(q.spent), tax: str2(q.tax), fees: str2(q.fees), creditTax: str2(q.creditTax),
  }));
}

export function quartersCsv(rows: Quarter[], currency: Currency): string {
  return [safeCsvRow(["Quarter", "Currency", "Bills", "Billed", "Taken off by credit notes", "Spent", "Tax on bills", "Fees on bills", "Tax on credit notes"]),
    ...rows.map((q) => safeCsvRow([q.quarter, currency, q.bills, q.billed, q.credited, q.spent, q.tax, q.fees, q.creditTax]))].join("\r\n");
}

/** Credit notes that match no bill, so no total here has them taken off. */
export function unmatchedCredits(input: Input, currency: Currency): { count: number; total: string } {
  const state = ownState(input);
  const matched = creditTargets(state);
  const left = state.invoices.filter((i) => i.isCredit && !i.voided && !isSimulated(i) && i.currency === currency && !matched.has(i.id));
  return { count: left.length, total: str2(left.reduce((t, i) => t.plus(D(i.total).abs()), D(0))) };
}

export interface PriceMove {
  key: string; vendorId: string; vendorName: string; description: string;
  firstPrice: string; firstDate: string; latestPrice: string; latestDate: string; changePct: number;
  /** The price difference times the quantity on the latest bill. */
  onLatest: string;
}

/** Lines with the same wording from one vendor whose unit price differs between the first and the latest bill. Largest effect first. */
export function priceMoves(state: Input, currency: Currency, today: string): PriceMove[] {
  const seen = new Map<string, { vendorId: string; vendorName: string; description: string; points: { date: string; price: Decimal; quantity: Decimal }[] }>();
  const bills = spent(state, today).map((b) => b.invoice).filter((i) => i.currency === currency).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  for (const i of bills) {
    // The same wording twice on one bill is one quantity-weighted price.
    const lines = new Map<string, { description: string; quantity: Decimal; value: Decimal }>();
    for (const l of i.lineItems) {
      if (l.kind !== "item" || !isValidDecimal(l.quantity) || !isValidDecimal(l.unitPrice) || D(l.quantity).lte(0) || D(l.unitPrice).lte(0)) continue;
      const key = normalizeDescription(l.description), old = lines.get(key);
      lines.set(key, { description: l.description, quantity: D(l.quantity).plus(old?.quantity ?? 0), value: D(l.quantity).times(D(l.unitPrice)).plus(old?.value ?? 0) });
    }
    for (const [key, l] of lines) {
      const id = `${i.vendorId}|${key}`, s = seen.get(id) ?? { vendorId: i.vendorId, vendorName: i.vendorName, description: l.description, points: [] };
      s.points.push({ date: i.date, price: l.value.div(l.quantity), quantity: l.quantity });
      s.vendorName = i.vendorName; s.description = l.description;
      seen.set(id, s);
    }
  }
  return [...seen].flatMap(([key, s]) => {
    const first = s.points[0], last = s.points[s.points.length - 1];
    const a = first.price.toDecimalPlaces(4), b = last.price.toDecimalPlaces(4);
    if (first.date === last.date || a.lte(0) || a.eq(b)) return [];
    return [{ key, vendorId: s.vendorId, vendorName: s.vendorName, description: s.description, firstPrice: a.toString(), firstDate: first.date, latestPrice: b.toString(), latestDate: last.date,
      changePct: b.minus(a).div(a).times(100).toNumber(), onLatest: str2(b.minus(a).times(last.quantity)) }];
  }).sort((x, y) => Math.abs(Number(y.onLatest)) - Math.abs(Number(x.onLatest)) || x.key.localeCompare(y.key));
}

export interface SpendMonth { month: string; bills: number; spent: string; /** The same month a year earlier; null when history does not reach it. */ lastYear: string | null; change: string | null }

/** Every calendar month from the first bill to the latest, newest first. A month without a bill is a real zero, not a missing row. */
export function byMonth(state: Input, currency: Currency, today: string): SpendMonth[] {
  const all = spent(state, today).filter((b) => b.invoice.currency === currency);
  if (!all.length) return [];
  const sums = new Map<number, { bills: number; total: Decimal }>();
  for (const b of all) { const m = sums.get(b.month) ?? { bills: 0, total: D(0) }; sums.set(b.month, { bills: m.bills + 1, total: m.total.plus(b.amount) }); }
  const first = Math.min(...sums.keys()), end = Math.max(...sums.keys());
  return Array.from({ length: end - first + 1 }, (_, k) => {
    const n = end - k, m = sums.get(n) ?? { bills: 0, total: D(0) };
    const old = n - 12 >= first ? sums.get(n - 12)?.total ?? D(0) : null;
    return { month: monthKey(n), bills: m.bills, spent: str2(m.total), lastYear: old === null ? null : str2(old), change: old === null ? null : str2(m.total.minus(old)) };
  });
}

/** One row per vendor, one column per month (oldest first), with totals both ways: the sheet an accountant asks for. */
export function vendorMonthCsv(state: Input, currency: Currency, today: string): string {
  const all = spent(state, today).filter((b) => b.invoice.currency === currency);
  const months = byMonth(state, currency, today).map((m) => m.month).reverse();
  const names = new Map(state.vendors.map((v) => [v.id, v.name]));
  const cells = new Map<string, { name: string; by: Map<string, Decimal> }>();
  for (const b of all) {
    const row = cells.get(b.invoice.vendorId) ?? { name: names.get(b.invoice.vendorId) ?? b.invoice.vendorName, by: new Map<string, Decimal>() };
    const m = monthKey(b.month);
    row.by.set(m, b.amount.plus(row.by.get(m) ?? 0));
    cells.set(b.invoice.vendorId, row);
  }
  const rows = [...cells.values()].sort((a, b) => a.name.localeCompare(b.name));
  const sum = (l: Decimal[]) => str2(l.reduce((t, v) => t.plus(v), D(0)));
  return [safeCsvRow(["Vendor", "Currency", ...months, "Total"]),
    ...rows.map((r) => safeCsvRow([r.name, currency, ...months.map((m) => str2(r.by.get(m) ?? D(0))), sum([...r.by.values()])])),
    safeCsvRow(["Total", currency, ...months.map((m) => sum(rows.map((r) => r.by.get(m) ?? D(0)))), sum(all.map((b) => b.amount))])].join("\r\n");
}
