/** Subscriptions, renewal calendar, zombie radar, negotiator-fee comparison and personal/shared split. Deterministic; money stays exact. */
import { D, Decimal, str2 } from "./audit/money";
import { daysBetween, DAY, parseISO } from "./audit/normalize";
import { addMonths, MONTHS, renewalRadar, type Cadence } from "./insights/radar";
import { isSimulated } from "./evidence";
import { caseFigures } from "./recovery";
import type { AppState, Currency, ISODate, RecoveryRecord, SubscriptionPrefs } from "./types";

export const DEFAULT_ALERT_DAYS = [7, 3, 1];
export const ZOMBIE_AFTER_DAYS = 90;
export const prefsOf = (s: AppState): SubscriptionPrefs => s.subscriptions ?? { alertDays: DEFAULT_ALERT_DAYS, vendors: {} };
const until = (from: ISODate, to: ISODate) => daysBetween(parseISO(from)!, parseISO(to)!);

export interface Subscription { vendorId: string; name: string; cadence: Cadence; amount: string; currency: Currency; since: ISODate; nextBill: ISODate | null; reviewedOn?: ISODate; trialEnds?: ISODate; zombie: boolean }

export function subscriptions(s: AppState, today: ISODate): Subscription[] {
  const prefs = prefsOf(s);
  return renewalRadar(s, today).flatMap((r) => {
    if (!r.cadence) return [];
    const bills = s.invoices.filter((i) => i.vendorId === r.vendorId && !i.isCredit && !isSimulated(i)).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const last = bills[bills.length - 1], p = prefs.vendors[r.vendorId];
    const reviewedOn = p?.reviewedOn;
    // Zombie: still billing, running for a while, and not confirmed as wanted recently.
    const zombie = r.nextBill !== null && until(bills[0].date, today) >= ZOMBIE_AFTER_DAYS && (!reviewedOn || until(reviewedOn, today) >= ZOMBIE_AFTER_DAYS);
    return [{ vendorId: r.vendorId, name: r.vendorName, cadence: r.cadence, amount: last.total, currency: last.currency, since: bills[0].date, nextBill: r.nextBill, reviewedOn, trialEnds: p?.trialEnds, zombie }];
  });
}

export type EventKind = "bill" | "renewal" | "cancel_by" | "trial_ends";
export interface CalendarEvent { date: ISODate; kind: EventKind; vendorId: string; vendorName: string; daysAway: number; amount?: string; currency?: Currency }

/** Everything dated within the horizon. Future bills are projected from the cadence; contract and trial dates are only the ones the person entered. */
export function calendarEvents(s: AppState, today: ISODate, horizon: number): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const add = (date: ISODate | null | undefined, kind: EventKind, vendorId: string, vendorName: string, extra: Partial<CalendarEvent> = {}) => {
    if (!date || parseISO(date) === null) return;
    const daysAway = until(today, date);
    if (daysAway >= 0 && daysAway <= horizon) out.push({ date, kind, vendorId, vendorName, daysAway, ...extra });
  };
  for (const sub of subscriptions(s, today)) {
    if (!sub.nextBill) continue;
    for (let n = 0; n < 24; n++) {
      const d = addMonths(sub.nextBill, n * MONTHS[sub.cadence]);
      if (until(today, d) > horizon) break;
      add(d, "bill", sub.vendorId, sub.name, { amount: sub.amount, currency: sub.currency });
    }
  }
  for (const r of renewalRadar(s, today)) { add(r.renewalDate, "renewal", r.vendorId, r.vendorName); add(r.deadline, "cancel_by", r.vendorId, r.vendorName); }
  for (const [id, p] of Object.entries(prefsOf(s).vendors)) { const v = s.vendors.find((x) => x.id === id); if (v) add(p.trialEnds, "trial_ends", id, v.name); }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.vendorName.localeCompare(b.vendorName));
}

export const EVENT_LABEL: Record<EventKind, string> = { bill: "Expected bill", renewal: "Renews", cancel_by: "Last day to cancel", trial_ends: "Free trial ends" };

/** Alerts fire inside each chosen window; the tightest window reached names the alert. Expected bills are not alerts. */
export function alerts(s: AppState, today: ISODate): (CalendarEvent & { window: number })[] {
  const days = [...prefsOf(s).alertDays].sort((a, b) => a - b);
  if (!days.length) return [];
  return calendarEvents(s, today, days[days.length - 1]).filter((e) => e.kind !== "bill").map((e) => ({ ...e, window: days.find((d) => e.daysAway <= d)! }));
}

export interface BrokerSaved { currency: Currency; kept: string; low: string; high: string }
/** What a negotiator charging 30–50% would have taken from money you actually got back. Promises and claims are not counted. */
export function brokerFeesSaved(records: RecoveryRecord[]): BrokerSaved[] {
  const sums = new Map<Currency, Decimal>();
  for (const r of records) { if (r.source === "demo" && records.some((x) => x.source !== "demo")) continue; const got = caseFigures(r).resolved; if (got.gt(0)) sums.set(r.currency, (sums.get(r.currency) ?? D(0)).plus(got)); }
  return [...sums].map(([currency, kept]) => ({ currency, kept: str2(kept), low: str2(kept.times("0.30")), high: str2(kept.times("0.50")) }));
}

/** Splits an amount so the two parts always add back to it exactly. `sharedPct` is the part other people carry. */
export function splitShare(total: string, sharedPct: number): { personal: string; shared: string } {
  const shared = D(str2(D(total).times(Math.min(100, Math.max(0, sharedPct))).div(100)));
  return { personal: str2(D(total).minus(shared)), shared: str2(shared) };
}

export const addDays = (d: ISODate, n: number): ISODate => new Date(parseISO(d)! + n * DAY).toISOString().slice(0, 10);
