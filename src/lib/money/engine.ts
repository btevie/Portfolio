import { D, Decimal, isValidDecimal, str2 } from "../audit/money";
import { daysBetween, normalizeVendor, parseISO } from "../audit/normalize";
import { billCategory } from "../parity/bills";
import { upcomingRenewals, type Sub } from "../subs/engine";
import { carriedOwed, plusCarried } from "../carried";
import { splitEvenly } from "../split";
import type { Invoice, ISODate, Vendor } from "../types";

/** Everything here is exact-cent Decimal math, per currency. Amounts in different currencies are never added together. */

/* ───────────── accounts and net worth ───────────── */
export type AccountKind = "checking" | "savings" | "credit" | "loan" | "asset";
export const ACCOUNT_KINDS: { id: AccountKind; label: string }[] = [
  { id: "checking", label: "Checking" }, { id: "savings", label: "Savings" }, { id: "credit", label: "Credit card" }, { id: "loan", label: "Loan" }, { id: "asset", label: "Other asset" },
];
/** `balance` is always the positive amount: what you hold, or what you owe on a card or loan. */
export interface Account { id: string; name: string; kind: AccountKind; balance: string; currency: string; spendable?: boolean }
export const isLiability = (k: AccountKind) => k === "credit" || k === "loan";
const spendable = (a: Account) => a.spendable ?? a.kind === "checking";

export interface NetWorth { currency: string; assets: string; liabilities: string; net: string; otherCurrency: number }
export interface CurrencyNetWorth { currency: string; assets: string; liabilities: string; net: string; accounts: number }
/** Net worth by currency. Each balance is exact-cent math and currencies are never compared or converted. */
export function netWorthByCurrency(accounts: Account[]): CurrencyNetWorth[] {
  const grouped = new Map<string, { assets: Decimal; liabilities: Decimal; accounts: number }>();
  for (const a of accounts) {
    const row = grouped.get(a.currency) ?? { assets: D(0), liabilities: D(0), accounts: 0 };
    if (isLiability(a.kind)) row.liabilities = row.liabilities.plus(D(a.balance));
    else row.assets = row.assets.plus(D(a.balance));
    row.accounts++;
    grouped.set(a.currency, row);
  }
  return [...grouped].map(([currency, row]) => ({ currency, assets: str2(row.assets), liabilities: str2(row.liabilities), net: str2(row.assets.minus(row.liabilities)), accounts: row.accounts }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}
export function netWorth(accounts: Account[], currency: string): NetWorth {
  let assets = D(0), liab = D(0), other = 0;
  for (const a of accounts) {
    if (a.currency !== currency) { other++; continue; }
    if (isLiability(a.kind)) liab = liab.plus(D(a.balance)); else assets = assets.plus(D(a.balance));
  }
  return { currency, assets: str2(assets), liabilities: str2(liab), net: str2(assets.minus(liab)), otherCurrency: other };
}

/* ───────────── savings goals ───────────── */
/** `setAside` is the amount kept back out of every pay period for this jar. */
export interface Goal { id: string; name: string; target: string; saved: string; currency: string; setAside?: string }
export function goalProgress(g: Goal) {
  const target = D(g.target), saved = D(g.saved);
  const pct = target.gt(0) ? Math.min(100, Math.floor(saved.div(target).times(100).toNumber())) : 0;
  return { pct, remaining: str2(Decimal.max(target.minus(saved), 0)), done: target.gt(0) && saved.gte(target) };
}

/* ───────────── safe to spend ───────────── */
export type PayCadence = "weekly" | "biweekly" | "monthly";
export interface Payday { next: ISODate; cadence: PayCadence }
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** `n` calendar months after `ms`, keeping the original day of the month and clamping it only for months that are too short. */
const monthsAfter = (ms: number, n: number) => {
  const x = new Date(ms), r = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1));
  r.setUTCDate(Math.min(x.getUTCDate(), new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate()));
  return r.getTime();
};
/** The first payday strictly after `asOf`. On payday itself the money is already in the balance, so the cycle that matters runs to the next one. */
export function nextPayday(p: Payday, asOf: ISODate): ISODate | null {
  const d0 = parseISO(p.next), now = parseISO(asOf);
  if (d0 === null || now === null) return null;
  if (d0 > now) return iso(d0);
  if (p.cadence === "monthly") {
    let n = Math.max(1, Math.floor((now - d0) / (31 * 86_400_000))); // never past the answer: a month is at most 31 days
    while (monthsAfter(d0, n) <= now) n++;
    return iso(monthsAfter(d0, n));
  }
  const step = (p.cadence === "weekly" ? 7 : 14) * 86_400_000;
  return iso(d0 + (Math.floor((now - d0) / step) + 1) * step);
}
/** Without a payday the window runs to the first of next month. */
export function monthEnd(asOf: ISODate): ISODate {
  const t = parseISO(asOf) ?? 0, x = new Date(t);
  return iso(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1));
}

export interface Outflow { id: string; label: string; date: ISODate; amount: string }
export interface SafeToSpend {
  currency: string; payday: ISODate; days: number; paydaySet: boolean;
  available: string; bills: Outflow[]; billsTotal: string; subs: Outflow[]; subsTotal: string; goalsReserve: string;
  /** Available minus everything already spoken for. Negative means you are short before payday. */
  safe: string; /** Per day until payday, rounded down to the cent so the allowance never over-promises. Zero when short. */ daily: string; short: boolean;
  spendableAccounts: number; otherCurrency: number;
}
export interface SafeInput { asOf: ISODate; currency: string; accounts: Account[]; payday: Payday | null; invoices: Invoice[]; subs: Sub[]; goals: Goal[] }

const owed = (i: Invoice) => Decimal.max(D(i.total).minus(i.paidAmount && isValidDecimal(i.paidAmount) ? D(i.paidAmount) : D(0)), 0);

export function safeToSpend(inp: SafeInput): SafeToSpend {
  const { asOf, currency } = inp;
  const pd = (inp.payday && nextPayday(inp.payday, asOf)) || monthEnd(asOf);
  const days = Math.max(1, daysBetween(parseISO(asOf) ?? 0, parseISO(pd) ?? 0));
  const spendAcc = inp.accounts.filter((a) => spendable(a) && !isLiability(a.kind));
  const mine = spendAcc.filter((a) => a.currency === currency);
  const available = mine.reduce((s, a) => s.plus(D(a.balance)), D(0));

  // Unpaid bills due by payday, including anything already overdue. Credit notes and scripted examples are never bills.
  const carried = carriedOwed(inp.invoices), due = (i: Invoice) => D(plusCarried(owed(i).toFixed(Math.max(2, owed(i).decimalPlaces())), carried, i.id));
  const bills: Outflow[] = inp.invoices
    .filter((i) => !i.isCredit && !i.voided && i.extraction !== "mock" && i.paymentStatus !== "paid" && i.currency === currency && parseISO(i.dueDate) !== null && i.dueDate <= pd && due(i).gt(0))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map((i) => ({ id: i.id, label: i.vendorName, date: i.dueDate, amount: str2(due(i)) }));
  const billDues = new Map<string, string[]>();
  for (const b of bills) { const v = inp.invoices.find((i) => i.id === b.id)?.vendorId; if (v) billDues.set(v, [...(billDues.get(v) ?? []), b.date]); }
  // The same charge only when the unpaid bill falls within about a billing period of the renewal; an older overdue bill does not stand in for a later renewal.
  const sameCharge = (vendorId: string, date: string) => (billDues.get(vendorId) ?? []).some((d) => Math.abs(daysBetween(parseISO(d) ?? 0, parseISO(date) ?? 0)) <= 15);

  // Renewals up to payday. A plan detected from bills is skipped while that vendor already has an unpaid bill counted above, so one charge is never taken twice.
  const subs: Outflow[] = upcomingRenewals(inp.subs.filter((s) => s.currency === currency && s.mark !== "cancelled"), asOf, days)
    .filter((r) => r.date <= pd && !(r.sub.source === "bills" && r.sub.vendorId && sameCharge(r.sub.vendorId, r.date)))
    .map((r) => ({ id: `${r.sub.key}@${r.date}`, label: r.sub.name, date: r.date, amount: str2(D(r.sub.amount)) }));

  let reserve = D(0);
  for (const g of inp.goals) if (g.currency === currency && g.setAside && isValidDecimal(g.setAside)) reserve = reserve.plus(Decimal.min(D(g.setAside), Decimal.max(D(g.target).minus(D(g.saved)), 0)));

  const billsT = bills.reduce((s, b) => s.plus(b.amount), D(0)), subsT = subs.reduce((s, b) => s.plus(b.amount), D(0));
  const safe = available.minus(billsT).minus(subsT).minus(reserve);
  return {
    currency, payday: pd, days, paydaySet: !!inp.payday && !!nextPayday(inp.payday, asOf), available: str2(available), bills, billsTotal: str2(billsT), subs, subsTotal: str2(subsT), goalsReserve: str2(reserve),
    safe: str2(safe), daily: safe.gt(0) ? safe.div(days).toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed(2) : "0.00", short: safe.lt(0),
    spendableAccounts: mine.length, otherCurrency: spendAcc.length - mine.length,
  };
}

/* ───────────── categories, rules, splits ───────────── */
export const BUDGET_CATEGORIES = ["Bills & Utilities", "Subscriptions", "Telecom", "Dining", "Groceries", "Transport", "Shopping", "Health", "Other"] as const;
export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];
export const isCategory = (v: unknown): v is BudgetCategory => (BUDGET_CATEGORIES as readonly string[]).includes(v as string);

/** A custom rule: any merchant whose name contains `match` (case-insensitive) goes to `category`. The first matching rule wins. */
export interface Rule { id: string; match: string; category: BudgetCategory }
export interface ManualTxn { id: string; date: ISODate; merchant: string; amount: string; currency: string; category?: BudgetCategory }
/** One slice of a split. A slice with a `person` other than "me" is someone else's share and is left out of your budgets. */
export interface SplitPart { category: BudgetCategory; amount: string; person?: string }

const KEYWORDS: [BudgetCategory, RegExp][] = [
  ["Dining", /\b(restaurant|cafe|café|coffee|pizza|pizzeria|burger|sushi|bistro|bakery|takeaway|take-away|uber ?eats|deliveroo|doordash|just ?eat|thuisbezorgd|starbucks|mcdonald'?s|bar|pub|diner)\b/i],
  ["Groceries", /\b(supermarket|grocer(y|ies)|albert heijn|aldi|lidl|tesco|walmart|jumbo|whole foods|carrefour|kroger|costco|trader joe'?s|rewe|edeka)\b/i],
  ["Transport", /\b(uber|lyft|taxi|train|railway|ns|bus|metro|fuel|petrol|gas station|shell|bp|esso|parking|transit|airline|airways|ov-?chip|bolt|flixbus)\b/i],
  ["Shopping", /\b(amazon|ikea|zalando|bol\.com|shop|store|mall|ebay|etsy|h&m|zara|apple store|best buy|target)\b/i],
  ["Health", /\b(pharmacy|apotheek|clinic|dentist|doctor|hospital|optician|physio|therapy|medical|health)\b/i],
];

export function categorize(name: string, rules: Rule[] = []): BudgetCategory {
  const n = name.toLowerCase();
  for (const r of rules) if (r.match.trim() && n.includes(r.match.trim().toLowerCase())) return r.category;
  for (const [c, re] of KEYWORDS) if (re.test(name)) return c;
  return "Other";
}

export function invoiceCategory(inv: Invoice, vendor: Vendor | undefined, rules: Rule[] = []): BudgetCategory {
  const byRule = rules.find((r) => r.match.trim() && inv.vendorName.toLowerCase().includes(r.match.trim().toLowerCase()));
  if (byRule) return byRule.category;
  if (inv.medical || vendor?.category === "Medical") return "Health";
  switch (billCategory(inv, vendor)) {
    case "telecom": return "Telecom";
    case "utility": return "Bills & Utilities";
    case "subscription": return "Subscriptions";
    default: return categorize(inv.vendorName);
  }
}

/** Splits `total` by whole-number weights to the cent (largest remainder), so the parts always add up exactly. */
export function allocate(total: string, weights: number[]): string[] {
  const sum = weights.reduce((a, w) => a + w, 0);
  if (!isValidDecimal(total) || !weights.length || weights.some((w) => !(w >= 0)) || sum <= 0) return [];
  const cents = D(total).times(100).toDecimalPlaces(0).toNumber();
  const raw = weights.map((w) => (cents * w) / sum), base = raw.map(Math.floor);
  let left = cents - base.reduce((a, v) => a + v, 0);
  raw.map((r, i) => ({ i, f: r - base[i] })).sort((a, b) => b.f - a.f || a.i - b.i).forEach(({ i }) => { if (left-- > 0) base[i]++; });
  return base.map((c) => (c / 100).toFixed(2));
}

/** Household shares: even split of one amount between people. */
export const householdParts = (total: string, people: string[], category: BudgetCategory): SplitPart[] =>
  splitEvenly(total, people).map((s) => ({ category, amount: s.amount, person: s.name }));

export function validateSplit(total: string, parts: SplitPart[]): string | null {
  if (parts.length < 2) return "A split needs at least two parts.";
  let sum = D(0);
  for (const p of parts) {
    if (!isCategory(p.category)) return "Pick a category for every part.";
    if (!/^\d+(\.\d{1,2})?$/.test(p.amount) || D(p.amount).lte(0)) return "Every part needs an amount above zero, to the cent.";
    sum = sum.plus(D(p.amount));
  }
  return sum.eq(D(total)) ? null : `The parts add up to ${str2(sum)}, not ${str2(D(total))}.`;
}
const isMe = (p: SplitPart) => !p.person || p.person.trim().toLowerCase() === "me";

export interface SpendEntry { id: string; refId: string; date: ISODate; label: string; amount: string; category: BudgetCategory; mine: boolean; source: "bill" | "manual"; split: boolean; total: string }

/** Every cost in one currency as category entries: saved bills plus hand-added spending, with splits applied. A split that no longer adds up to the current total is ignored. */
export function spendEntries(a: { invoices: Invoice[]; vendors: Vendor[]; manual: ManualTxn[]; rules: Rule[]; splits: Record<string, SplitPart[]>; currency: string }): SpendEntry[] {
  const vendorOf = new Map(a.vendors.map((v) => [v.id, v]));
  const out: SpendEntry[] = [];
  const push = (refId: string, date: ISODate, label: string, total: string, base: BudgetCategory, source: SpendEntry["source"]) => {
    const parts = a.splits[refId];
    if (parts && validateSplit(total, parts) === null) parts.forEach((p, n) => out.push({ id: `${refId}#${n}`, refId, date, label, amount: p.amount, category: p.category, mine: isMe(p), source, split: true, total }));
    else out.push({ id: refId, refId, date, label, amount: total, category: base, mine: true, source, split: false, total });
  };
  for (const i of a.invoices) {
    if (i.isCredit || i.voided || i.extraction === "mock" || i.currency !== a.currency || parseISO(i.date) === null || !isValidDecimal(i.total) || D(i.total).lte(0)) continue;
    push(i.id, i.date, i.vendorName, str2(D(i.total)), invoiceCategory(i, vendorOf.get(i.vendorId), a.rules), "bill");
  }
  for (const m of a.manual) {
    if (m.currency !== a.currency || parseISO(m.date) === null || !isValidDecimal(m.amount) || D(m.amount).lte(0)) continue;
    push(m.id, m.date, m.merchant, str2(D(m.amount)), m.category ?? categorize(m.merchant, a.rules), "manual");
  }
  return out.sort((x, y) => y.date.localeCompare(x.date));
}

/* ───────────── rollups, insights, budgets ───────────── */
export type Rollup = Record<BudgetCategory, Decimal>;
export const monthOf = (d: ISODate) => d.slice(0, 7);
export function rollup(entries: SpendEntry[], month: string): Rollup {
  const r = Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c, D(0)])) as Rollup;
  for (const e of entries) if (e.mine && monthOf(e.date) === month) r[e.category] = r[e.category].plus(D(e.amount));
  return r;
}
export const shiftMonth = (month: string, by: number): string => {
  const [y, m] = month.split("-").map(Number), n = y * 12 + (m - 1) + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};

export interface CategoryInsight { category: BudgetCategory; spent: string; avg: string; deltaPct: number | null; trend: "up" | "down" | "flat" | "new" }
/** This month's spend per category against the average of the three full months before it. No average (nothing earlier) means no comparison. */
export function insights(entries: SpendEntry[], asOf: ISODate): CategoryInsight[] {
  const month = monthOf(asOf), prev = [1, 2, 3].map((n) => rollup(entries, shiftMonth(month, -n))), now = rollup(entries, month);
  return BUDGET_CATEGORIES.map((category) => {
    const avg = prev.reduce((s, r) => s.plus(r[category]), D(0)).div(3).toDecimalPlaces(2, Decimal.ROUND_HALF_UP), spent = now[category];
    const deltaPct = avg.gt(0) ? Math.round(spent.minus(avg).div(avg).times(1000).toNumber()) / 10 : null;
    const trend: CategoryInsight["trend"] = deltaPct === null ? (spent.gt(0) ? "new" : "flat") : deltaPct >= 5 ? "up" : deltaPct <= -5 ? "down" : "flat";
    return { category, spent: str2(spent), avg: str2(avg), deltaPct, trend };
  }).filter((i) => D(i.spent).gt(0) || D(i.avg).gt(0));
}

export type Budgets = Partial<Record<BudgetCategory, string>>;
export interface BudgetLine { category: BudgetCategory; limit: string; spent: string; left: string; pct: number; status: "ok" | "near" | "over" }
export const NEAR_AT = 80;
/** `near` from 80% of the limit; `over` only once spending is above the limit (exactly at the limit is still ok). */
export function budgetLines(budgets: Budgets, r: Rollup): BudgetLine[] {
  const out: BudgetLine[] = [];
  for (const c of BUDGET_CATEGORIES) {
    const lim = budgets[c];
    if (!lim || !isValidDecimal(lim) || D(lim).lte(0)) continue;
    const spent = r[c], limit = D(lim), ratio = spent.div(limit).times(100);
    out.push({ category: c, limit: str2(limit), spent: str2(spent), left: str2(limit.minus(spent)), pct: Math.floor(ratio.toNumber()), status: spent.gt(limit) ? "over" : ratio.gte(NEAR_AT) ? "near" : "ok" });
  }
  return out;
}

/* ───────────── bills vs memberships ───────────── */
/** Bills & Utilities (utility, telecom, general invoices, medical) apart from Subscriptions & Memberships (software, streaming, hand-added plans). */
export function groupRecurring(subs: Sub[]): { bills: Sub[]; memberships: Sub[] } {
  const live = subs.filter((s) => s.mark !== "cancelled" && !s.paused);
  const isMember = (s: Sub) => s.category === "subscription" || s.category === "manual";
  return { bills: live.filter((s) => !isMember(s)), memberships: live.filter(isMember) };
}
/** Same vendor: equal names, or a multi-word name that starts the other ("Gym Club" and "Gym Club Amsterdam"). A single word such as "Apple" must match exactly, so it never catches "Apple Store". */
export const sameVendor = (a: string, b: string) => {
  const x = normalizeVendor(a), y = normalizeVendor(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.includes(" ") && long.startsWith(short + " ");
};
