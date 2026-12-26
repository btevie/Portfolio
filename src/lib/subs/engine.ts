import { daysBetween, parseISO } from "../audit/normalize";
import { safeCsvRow } from "../csv-safe";
import { readPayDetails } from "../ap/payee-drift";
import { billCategory, realBills, type BillCategory } from "../parity/bills";
import type { Invoice, ISODate, Vendor } from "../types";

/** Subscriptions come from two places: bills saved on this device (detected) and ones the person adds by hand. */
export type Cadence = "weekly" | "monthly" | "quarterly" | "yearly";
export type Mark = "keep" | "cancel" | "cancelled";
export const CADENCE_DAYS: Record<Cadence, number> = { weekly: 7, monthly: 30.4375, quarterly: 91.3125, yearly: 365.25 };
export const CADENCE_LABEL: Record<Cadence, string> = { weekly: "Weekly", monthly: "Monthly", quarterly: "Quarterly", yearly: "Yearly" };
const PER_MONTH: Record<Cadence, number> = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };
const DAY = 86_400_000;

export type Rail = "Card" | "SEPA / Direct Debit" | "PayPal" | "App Store";
export const RAILS: Rail[] = ["Card", "SEPA / Direct Debit", "PayPal", "App Store"];
/** Notice most plans want before a renewal. An assumption: the person can set the real figure per plan. */
export const DEFAULT_NOTICE: Record<Cadence, number> = { weekly: 1, monthly: 3, quarterly: 14, yearly: 30 };

export interface ManualSub {
  id: string; name: string; amount: number; currency: string; cadence: Cadence; nextDate: ISODate; trialEnds?: ISODate; note?: string; cancelUrl?: string; rail?: Rail; noticeDays?: number;
}
export interface SubStore {
  manual: ManualSub[]; marks: Record<string, Mark>;
  /** Day a plan was marked Cancelled, to spot charges that keep coming after it. */
  since: Record<string, ISODate>;
  /** Notice days the person set per plan. */
  notice: Record<string, number>;
  /** How often the person uses each plan, for cost per use. Absent in data saved before this existed. */
  usage?: Record<string, "daily" | "weekly" | "monthly" | "unused">;
  /** Plans on pause: the day charges start again. */
  pausedUntil?: Record<string, ISODate>;
  /** Return or warranty end date the person set, by invoice id. */
  coverEnds?: Record<string, ISODate>;
  /** People sharing a plan, the person included. */
  shares?: Record<string, number>;
}
export const EMPTY_STORE: SubStore = { manual: [], marks: {}, since: {}, notice: {} };

/** A price rise: old rate to new rate, when it started, and what the higher rate has cost since (exact cents). */
export interface Hike { prior: number; current: number; startDate: ISODate; cycles: number; excess: number; pct: number }

export interface Sub {
  key: string; source: "bills" | "manual"; name: string; currency: string; cadence: Cadence; amount: number;
  /** Cost per month and per year at the latest amount. */
  monthly: number; yearly: number; nextDate: ISODate; /** Set when bills stopped arriving: the last one seen. Not counted or predicted until you mark it "keep". */ lapsed?: ISODate; /** The date the rhythm is counted from, so a 31st survives a short month. */ anchor?: ISODate; daysUntil: number; category: BillCategory | "manual";
  series: { date: ISODate; amount: number }[];
  /** Latest amount against the previous one, and against the first one saved. Null when there is only one bill. */
  lastChangePct: number | null; sinceFirstPct: number | null;
  confidence: "high" | "low"; trialEnds?: ISODate; trialDaysLeft?: number; mark?: Mark; invoiceId?: string; vendorId?: string; note?: string; cancelUrl?: string;
  usage?: "daily" | "weekly" | "monthly" | "unused";
  rail?: Rail; /** How it is paid, with the account or card ending when the bill states one: "Card ••1234", "SEPA ••4300". */ railLabel?: string; hike?: Hike; noticeDays: number; noticeAssumed: boolean; cutoffDate: ISODate;
  /** On pause: the day charges start again. Not counted until then. */
  paused?: ISODate;
  /** Set when the plan is shared: how many pay, and your part per month in cents-exact money. Totals still count the whole charge. */
  people?: number; myMonthly?: number;
  /** Bills dated after the day it was marked Cancelled. */
  zombie?: { count: number; amount: number; since: ISODate };
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r2 = (n: number) => Math.round(n * 100) / 100;
const cents = (n: number) => Math.round(n * 100);
const fromCents = (c: number) => c / 100;
const addDaysIso = (d: ISODate, n: number): ISODate => iso((parseISO(d) ?? 0) + n * DAY);
const RAIL_TEXT: [RegExp, Rail][] = [[/paypal/i, "PayPal"], [/app ?store|itunes|google play/i, "App Store"]];
/** The payment rail as the person would say it, with the ending only when the bill or the person gave one. */
function railLabelOf(inv: Invoice, rail: Rail | undefined): string | undefined {
  const d = readPayDetails(inv);
  const end = d.accountSuffix ? ` ••${d.accountSuffix.slice(-4)}` : "";
  if (d.method === "card") return `Card${end}`;
  if (d.method === "direct_debit") return `Direct debit${end}`;
  if (d.method === "bank_transfer" || (!rail && d.iban)) return `SEPA${end}`;
  return rail === "SEPA / Direct Debit" ? `SEPA${end}` : rail;
}
function railOf(inv: Invoice): Rail | undefined {
  const m = inv.payDetails?.method;
  if (m === "card") return "Card";
  if (m === "direct_debit") return "SEPA / Direct Debit";
  const text = `${inv.vendorName} ${inv.lineItems.map((l) => l.description).join(" ")}`;
  return RAIL_TEXT.find(([re]) => re.test(text))?.[1];
}
/** The latest price rise in a series of bills: from the first bill at the new rate, with the excess paid at that rate or above. */
export function hikeOf(series: { date: ISODate; amount: number }[]): Hike | undefined {
  let k = -1;
  for (let i = series.length - 1; i > 0; i--) if (cents(series[i].amount) > cents(series[i - 1].amount)) { k = i; break; }
  if (k < 1) return undefined;
  const prior = cents(series[k - 1].amount);
  let excess = 0, cycles = 0;
  for (let i = k; i < series.length; i++) { const d = cents(series[i].amount) - prior; if (d > 0) { excess += d; cycles++; } }
  const current = cents(series[series.length - 1].amount);
  return { prior: fromCents(prior), current: fromCents(current), startDate: series[k].date, cycles, excess: fromCents(excess), pct: Math.round(((current - prior) / prior) * 1000) / 10 };
}
/** One definition of "price hike" for every badge, button, count and total: a plan still running whose current rate is at least 1% above the rate before the rise. */
export const isHike = (s: Sub): boolean => s.mark !== "cancelled" && s.hike !== undefined && s.hike.pct >= 1;
/** What a hike costs from now on, in exact cents: per charge, per month and per year. */
export function hikeDelta(s: Sub): { pct: number; perCycle: number; perMonth: number; perYear: number } {
  const h = s.hike;
  if (!h) return { pct: 0, perCycle: 0, perMonth: 0, perYear: 0 };
  const c = cents(h.current) - cents(h.prior);
  return { pct: h.pct, perCycle: fromCents(c), perMonth: fromCents(Math.round(c * PER_MONTH[s.cadence])), perYear: fromCents(Math.round(c * PER_MONTH[s.cadence] * 12)) };
}
const pct = (to: number, from: number) => (from > 0 ? Math.round(((to - from) / from) * 1000) / 10 : null);

/** The usual gap between bills, snapped to a billing rhythm; null when the gaps do not look regular. */
export function cadenceOf(gaps: number[]): Cadence | null {
  if (!gaps.length) return null;
  const g = median(gaps);
  const near = (d: number, tol: number) => Math.abs(g - d) <= tol;
  if (near(7, 2)) return "weekly";
  if (near(30.4, 6)) return "monthly";
  if (near(91, 12)) return "quarterly";
  if (near(365, 30)) return "yearly";
  return null;
}

/** The n-th billing date from an anchor (n may be negative). Month rhythms keep the anchor's day of the month, clamped to each month's end, so a 31st never drifts to the 28th. */
function nth(ms: number, cadence: Cadence, n: number): number {
  if (cadence === "weekly") return ms + n * 7 * DAY;
  const months = n * (cadence === "monthly" ? 1 : cadence === "quarterly" ? 3 : 12);
  const x = new Date(ms);
  const r = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + months, 1));
  r.setUTCDate(Math.min(x.getUTCDate(), new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate()));
  return r.getTime();
}

/** First renewal on the rhythm that is not before `asOf`; `minN` skips occurrences up to that index (1 = the one after the anchor). */
export function rollForward(from: ISODate, cadence: Cadence, asOf: ISODate, minN = 0): ISODate {
  const d = parseISO(from);
  const now = parseISO(asOf);
  if (d === null || now === null) return from;
  const days = cadence === "weekly" ? 7 : cadence === "monthly" ? 31 : cadence === "quarterly" ? 92 : 366;
  let n = Math.max(minN, Math.floor((now - d) / (days * DAY)) - 1); // never past the answer, so the search below is short
  while (nth(d, cadence, n) < now) n++;
  return iso(nth(d, cadence, n));
}

const PERIOD_DAYS: Record<Cadence, number> = { weekly: 7, monthly: 31, quarterly: 92, yearly: 366 };

export function detectSubs(invoices: Invoice[], vendors: Vendor[], asOf: ISODate): Sub[] {
  const vendorOf = new Map(vendors.map((v) => [v.id, v]));
  const groups = new Map<string, Invoice[]>();
  for (const b of realBills(invoices)) {
    if (b.medical) continue;
    const k = `${b.vendorId}|${b.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  const out: Sub[] = [];
  for (const [key, list] of groups) {
    const last = list[list.length - 1];
    const category = billCategory(last, vendorOf.get(last.vendorId));
    const gaps = list.slice(1).map((b, n) => daysBetween(parseISO(list[n].date)!, parseISO(b.date)!)).filter((g) => g >= 5);
    let cadence = cadenceOf(gaps);
    let confidence: Sub["confidence"] = "high";
    // One bill from a software/subscription vendor: assume monthly, and say so.
    if (!cadence) {
      if (list.length === 1 && category === "subscription") { cadence = "monthly"; confidence = "low"; } else continue;
    }
    if (list.length >= 2 && gaps.length < list.length - 1 && gaps.length < 2) confidence = "low";
    const series = list.map((b) => ({ date: b.date, amount: r2(Number(b.total)) })).filter((s) => Number.isFinite(s.amount) && s.amount > 0);
    if (!series.length) continue;
    const amount = series[series.length - 1].amount;
    const prev = series.length > 1 ? series[series.length - 2].amount : null;
    out.push({
      key, source: "bills", name: last.vendorName, currency: last.currency, cadence, amount, monthly: r2(amount * PER_MONTH[cadence]), yearly: r2(amount * PER_MONTH[cadence] * 12),
      nextDate: rollForward(last.date, cadence, asOf, 1), anchor: last.date, daysUntil: 0, category, series,
      lastChangePct: prev === null ? null : pct(amount, prev), sinceFirstPct: series.length > 1 ? pct(amount, series[0].amount) : null,
      confidence, ...(daysBetween(parseISO(last.date) ?? 0, parseISO(asOf) ?? 0) > PERIOD_DAYS[cadence] * 2 + 15 ? { lapsed: last.date } : {}), invoiceId: last.id, vendorId: last.vendorId, rail: railOf(last), railLabel: railLabelOf(last, railOf(last)), hike: hikeOf(series),
      noticeDays: DEFAULT_NOTICE[cadence], noticeAssumed: true, cutoffDate: "",
    });
  }
  return out;
}

/** Detected and hand-added subscriptions together, with the person's keep / cancel marks applied. */
export function allSubs(invoices: Invoice[], vendors: Vendor[], store: SubStore, asOf: ISODate): Sub[] {
  const now = parseISO(asOf) ?? 0;
  const manualKeys = new Set(store.manual.map((m) => m.name.trim().toLowerCase()));
  const detected = detectSubs(invoices, vendors, asOf).filter((s) => !manualKeys.has(s.name.trim().toLowerCase()));
  const manual: Sub[] = store.manual.map((m) => ({
    key: `m:${m.id}`, source: "manual", name: m.name, currency: m.currency, cadence: m.cadence, amount: m.amount, monthly: r2(m.amount * PER_MONTH[m.cadence]), yearly: r2(m.amount * PER_MONTH[m.cadence] * 12),
    nextDate: rollForward(m.nextDate, m.cadence, asOf), anchor: m.nextDate, daysUntil: 0, category: "manual", series: [{ date: m.nextDate, amount: m.amount }], lastChangePct: null, sinceFirstPct: null,
    confidence: "high", trialEnds: m.trialEnds, note: m.note, cancelUrl: m.cancelUrl, rail: m.rail, railLabel: m.rail === "SEPA / Direct Debit" ? "SEPA" : m.rail,
    noticeDays: m.noticeDays ?? DEFAULT_NOTICE[m.cadence], noticeAssumed: m.noticeDays === undefined, cutoffDate: "",
  }));
  return [...detected, ...manual].map((raw) => {
    const until = store.marks[raw.key] === "cancelled" ? undefined : store.pausedUntil?.[raw.key];
    const paused = until && until > asOf ? until : undefined;
    // The first charge on the usual rhythm from the day the pause ends, so calendars and reminders follow it.
    // Bills stop arriving during a pause, so a plan is not "lapsed" until two periods after it ended.
    const justResumed = until !== undefined && daysBetween(parseISO(until) ?? 0, now) <= PERIOD_DAYS[raw.cadence] * 2 + 15;
    const s: Sub = { ...raw, ...(justResumed ? { lapsed: undefined } : {}), ...(paused ? { paused, nextDate: rollForward(raw.anchor ?? raw.nextDate, raw.cadence, paused) } : {}) };
    const n = parseISO(s.nextDate);
    const t = s.trialEnds ? parseISO(s.trialEnds) : null;
    const set = store.notice[s.key];
    const noticeDays = set ?? s.noticeDays;
    const since = store.since[s.key];
    const late = since && store.marks[s.key] === "cancelled" ? (s.source === "bills" ? s.series.filter((p) => p.date > since) : []) : [];
    const zombie = late.length ? { count: late.length, amount: fromCents(late.reduce((a, p) => a + cents(p.amount), 0)), since } : undefined;
    const at = Math.round(((parseISO(raw.nextDate) ?? now) - now) / DAY); // sorted by the usual date, so pausing a plan does not move its row
    const people = store.shares?.[s.key];
    const sub: Sub = { ...s, ...(people ? { people, myMonthly: fromCents(Math.ceil(cents(s.monthly) / people)) } : {}), ...(store.marks[s.key] === "keep" ? { lapsed: undefined } : {}), noticeDays, noticeAssumed: set === undefined && s.noticeAssumed, cutoffDate: addDaysIso(s.nextDate, -noticeDays), ...(zombie ? { zombie } : {}), mark: store.marks[s.key], usage: store.usage?.[s.key], daysUntil: n === null ? 0 : Math.round((n - now) / DAY), ...(t !== null ? { trialDaysLeft: Math.round((t - now) / DAY) } : {}) };
    return { sub, at };
  }).sort((a, b) => a.at - b.at).map((x) => x.sub);
}

export interface SubSummary {
  currency: string; active: number; monthly: number; yearly: number; hikes: Sub[]; dueSoon: Sub[]; trials: Sub[];
  /** Per year, for subscriptions marked cancelled or "to cancel". */
  savedYearly: number; toCancelYearly: number; hikeYearly: number; recoverableYearly: number; retroExcess: number; zombies: Sub[]; next?: Sub; byCategory: { category: string; monthly: number }[]; biggest?: Sub;
}

/** Totals are per currency: amounts in different currencies are never added together. */
export function summarize(subs: Sub[], currency: string, soonDays = 14): SubSummary {
  const mine = subs.filter((s) => s.currency === currency);
  const live = mine.filter((s) => s.mark !== "cancelled" && !s.lapsed && !s.paused);
  const sum = (l: Sub[], f: (s: Sub) => number) => r2(l.reduce((a, s) => a + f(s), 0));
  const cats = new Map<string, number>();
  for (const s of live) cats.set(s.category, (cats.get(s.category) ?? 0) + s.monthly);
  const hikes = live.filter(isHike);
  const hikeYearly = sum(hikes, (s) => hikeDelta(s).perYear);
  const toCancelYearly = sum(mine.filter((s) => s.mark === "cancel" && !s.lapsed), (s) => s.yearly);
  return {
    hikeYearly, recoverableYearly: r2(sum(hikes.filter((s) => s.mark !== "cancel"), (s) => hikeDelta(s).perYear) + toCancelYearly), retroExcess: sum(live, (s) => s.hike?.excess ?? 0),
    zombies: mine.filter((s) => s.zombie), next: [...live].filter((s) => s.daysUntil >= 0).sort((a, b) => a.daysUntil - b.daysUntil)[0],
    currency, active: live.length, monthly: sum(live, (s) => s.monthly), yearly: sum(live, (s) => s.yearly),
    hikes: hikes.sort((a, b) => (b.hike?.pct ?? 0) - (a.hike?.pct ?? 0) || a.key.localeCompare(b.key)),
    dueSoon: live.filter((s) => s.daysUntil >= 0 && s.daysUntil <= soonDays),
    trials: live.filter((s) => s.trialDaysLeft !== undefined && s.trialDaysLeft >= 0 && s.trialDaysLeft <= 14),
    savedYearly: sum(mine.filter((s) => s.mark === "cancelled"), (s) => s.yearly), toCancelYearly,
    byCategory: [...cats].map(([category, monthly]) => ({ category, monthly: r2(monthly) })).sort((a, b) => b.monthly - a.monthly),
    biggest: [...live].sort((a, b) => b.yearly - a.yearly)[0],
  };
}

/** Every renewal that falls in the next `days` days, repeating the rhythm; used for the calendar view. */
export function upcomingRenewals(subs: Sub[], asOf: ISODate, days = 60): { date: ISODate; sub: Sub }[] {
  const end = (parseISO(asOf) ?? 0) + days * DAY;
  const out: { date: ISODate; sub: Sub }[] = [];
  for (const s of subs) {
    if (s.mark === "cancelled" || s.lapsed) continue;
    const anchor = parseISO(s.anchor ?? s.nextDate);
    if (anchor === null) continue;
    const from = parseISO(s.nextDate) ?? anchor; // renewals start at the next one, not at the bill the rhythm was counted from
    let n = 0; while (n < 5000 && nth(anchor, s.cadence, n) < from) n++;
    for (let i = n; i < n + 60 && nth(anchor, s.cadence, i) <= end; i++) out.push({ date: iso(nth(anchor, s.cadence, i)), sub: s });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** The summary line and copyable text for the plans in a "Price hikes" or "Want to cancel" view. Totals are per year, exact to the cent, in the list's own currency. */
export function actionStrip(kind: "hikes" | "cancel", subs: Sub[]): { count: number; annual: number; headline: string; text: string } {
  const list = kind === "hikes" ? subs.filter(isHike) : subs.filter((s) => s.mark === "cancel");
  const f = (n: number, c: string) => new Intl.NumberFormat("en-IE", { style: "currency", currency: c }).format(n);
  const annual = fromCents(list.reduce((a, s) => a + cents(kind === "hikes" ? hikeDelta(s).perYear : s.yearly), 0));
  const cur = list[0]?.currency ?? "EUR";
  const lines = list.map((s) => {
    const how = s.railLabel ?? s.rail;
    if (kind === "hikes") { const h = s.hike!, d = hikeDelta(s); return `${s.name}: ${f(h.prior, s.currency)} to ${f(h.current, s.currency)} (+${h.pct}%) since ${h.startDate}, ${f(d.perYear, s.currency)} more a year${how ? `. Paid by ${how}` : ""}.`; }
    return `${s.name}: cancel by ${s.cutoffDate} (${s.noticeDays} days notice${s.noticeAssumed ? ", assumed" : ""}); next charge ${f(s.amount, s.currency)} on ${s.nextDate}. ${s.cancelUrl ? `Cancel at ${s.cancelUrl}.` : how ? `Paid by ${how}: cancel through that provider.` : "Check the plan's account page."}`;
  });
  const headline = `${list.length} plan${list.length === 1 ? "" : "s"}, ${f(annual, cur)} a year ${kind === "hikes" ? "more than before the rises" : "if cancelled"}`;
  return { count: list.length, annual, headline, text: list.length ? `${kind === "hikes" ? "Price hikes to push back on" : "Plans to cancel"}: ${headline}\n\n${lines.join("\n")}` : "" };
}

export function subsCsv(subs: Sub[]): string {
  const rows = [safeCsvRow(["Name", "Currency", "Amount", "Cadence", "Per month", "Per year", "Next renewal", "Change vs previous %", "Since first %", "Price hike %", "Hike extra per year", "Paid by", "Cancel by", "Status", "Source"])];
  for (const s of subs) rows.push(safeCsvRow([s.name, s.currency, s.amount, s.cadence, s.monthly, s.yearly, s.nextDate, s.lastChangePct ?? "", s.sinceFirstPct ?? "", isHike(s) ? s.hike!.pct : "", isHike(s) ? hikeDelta(s).perYear : "", s.railLabel ?? s.rail ?? "", s.cutoffDate, s.paused ? `paused until ${s.paused}` : s.mark ?? "", s.source]));
  return rows.join("\r\n");
}

/** Every charge between two instants (start included, end excluded), including days already past. */
function renewalsBetween(subs: Sub[], start: number, end: number): { date: ISODate; sub: Sub }[] {
  const out: { date: ISODate; sub: Sub }[] = [];
  for (const s of subs) {
    if (s.mark === "cancelled" || s.lapsed) continue;
    const anchor = parseISO(s.anchor ?? s.nextDate);
    if (anchor === null) continue;
    const from = s.paused ? parseISO(s.paused)! : -Infinity; // no charges while paused
    for (let n = -80; n <= 80; n++) { const d = nth(anchor, s.cadence, n); if (d >= from && d >= start && d < end) out.push({ date: iso(d), sub: s }); }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Every charge that falls in one calendar month (month is 0-11). */
export const renewalsInMonth = (subs: Sub[], year: number, month: number) => renewalsBetween(subs, Date.UTC(year, month, 1), Date.UTC(year, month + 1, 1));

/** Last days to cancel before a charge, for the charges whose cancel-by day falls in this month. */
export function cutoffsInMonth(subs: Sub[], year: number, month: number): { date: ISODate; sub: Sub; renews: ISODate }[] {
  const start = Date.UTC(year, month, 1), end = Date.UTC(year, month + 1, 1);
  const out: { date: ISODate; sub: Sub; renews: ISODate }[] = [];
  for (const r of renewalsBetween(subs, start, end + (Math.max(0, ...subs.map((s) => s.noticeDays)) + 1) * DAY)) {
    const d = addDaysIso(r.date, -r.sub.noticeDays);
    if (d >= iso(start) && d < iso(end)) out.push({ date: d, sub: r.sub, renews: r.date });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Whole-number percentages that add up to exactly 100 (largest remainder), so a legend never reads 99% or 101%. */
export function percentSplit(values: number[]): number[] {
  const total = values.reduce((a, v) => a + v, 0);
  if (total <= 0) return values.map(() => 0);
  const raw = values.map((v) => (v / total) * 100);
  const base = raw.map(Math.floor);
  let left = 100 - base.reduce((a, v) => a + v, 0);
  raw.map((r, i) => ({ i, f: r - base[i] })).sort((a, b) => b.f - a.f).forEach(({ i }) => { if (left-- > 0) base[i]++; });
  return base;
}
