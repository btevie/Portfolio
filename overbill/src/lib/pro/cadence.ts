/**
 * Expected-bill ("missing bill") detector. A vendor's billing rhythm (weekly, every two weeks, monthly, quarterly, twice a year, yearly) is
 * inferred from the dates of the bills already here, and a bill that should have arrived by now, or before a month closes, is listed
 * with what it usually costs so it can be accrued. Deterministic: calendar arithmetic and medians only, no guessing beyond that.
 */
import { toMinor, fromMinor } from "../engine/minor";
import type { Invoice, ISODate, Vendor } from "../types";

export type Cadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "semiannual" | "annual";
interface Class { id: Cadence; days: number; tol: number; months?: number; grace: number; label: string }
const CLASSES: Class[] = [
  { id: "weekly", days: 7, tol: 2, grace: 2, label: "every week" },
  { id: "biweekly", days: 14, tol: 3, grace: 3, label: "every two weeks" },
  { id: "monthly", days: 30.4, tol: 4.5, months: 1, grace: 5, label: "every month" },
  { id: "quarterly", days: 91.3, tol: 8, months: 3, grace: 10, label: "every quarter" },
  { id: "semiannual", days: 182.6, tol: 12, months: 6, grace: 14, label: "twice a year" },
  { id: "annual", days: 365.25, tol: 16, months: 12, grace: 21, label: "once a year" },
];
const DAY = 86_400_000;
const t = (d: string): number => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); if (!m) return NaN; const x = Date.UTC(+m[1], +m[2] - 1, +m[3]); const b = new Date(x); return b.getUTCFullYear() === +m[1] && b.getUTCMonth() === +m[2] - 1 && b.getUTCDate() === +m[3] ? x : NaN; };
const iso = (x: number): ISODate => new Date(x).toISOString().slice(0, 10);
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

/** `n` calendar months after a date, on the given day of the month (kept at the month's end when the month is shorter). */
export function addMonths(date: ISODate, n: number, day?: number): ISODate {
  const x = new Date(t(date)), want = day ?? x.getUTCDate();
  const first = Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1);
  const last = new Date(Date.UTC(new Date(first).getUTCFullYear(), new Date(first).getUTCMonth() + 1, 0)).getUTCDate();
  const f = new Date(first);
  return iso(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), Math.min(want, last)));
}

export interface CadenceFit { cadence: Cadence; label: string; /** Typical days between bills. */ typicalDays: number; /** Gaps that fit the rhythm / gaps looked at (a skipped cycle is not counted either way). */ fit: number; of: number; skipped: number; /** Median day of the month the bills carry. */ dayOfMonth: number }

/** The rhythm of a list of bill dates, or null when there is none to speak of: fewer than three bills, or gaps that do not agree. */
export function inferCadence(dates: ISODate[]): CadenceFit | null {
  const ts = [...new Set(dates.map(t).filter((x) => !Number.isNaN(x)))].sort((a, b) => a - b).slice(-10);
  if (ts.length < 3) return null;
  const gaps = ts.slice(1).map((x, i) => Math.round((x - ts[i]) / DAY));
  const med = median(gaps);
  let best: { c: Class; fit: number; skipped: number; of: number } | null = null;
  for (const c of CLASSES) {
    if (Math.abs(med - c.days) > c.tol) continue;
    const fits = gaps.filter((g) => Math.abs(g - c.days) <= c.tol).length;
    const skipped = gaps.filter((g) => Math.abs(g - 2 * c.days) <= c.tol * 1.5 && Math.abs(g - c.days) > c.tol).length;
    const of = gaps.length - skipped;
    if (fits >= 2 && fits / of >= 0.75) { if (!best || fits / of > best.fit / best.of) best = { c, fit: fits, skipped, of }; }
  }
  if (!best) return null;
  return { cadence: best.c.id, label: best.c.label, typicalDays: Math.round(median(gaps.filter((g) => Math.abs(g - best!.c.days) <= best!.c.tol))), fit: best.fit, of: best.of, skipped: best.skipped, dayOfMonth: Math.round(median(ts.map((x) => new Date(x).getUTCDate()))) };
}

const classOf = (c: Cadence) => CLASSES.find((x) => x.id === c)!;
/** The date the bill after `last` is due to arrive. Calendar-month rhythms keep the usual day of the month; shorter ones count days. */
export function nextExpected(last: ISODate, fit: CadenceFit): ISODate {
  const c = classOf(fit.cadence);
  return c.months ? addMonths(last, c.months, fit.dayOfMonth) : iso(t(last) + Math.round(c.days) * DAY);
}

export interface ExpectedBill {
  vendorId: string; vendorName: string; currency: string;
  cadence: Cadence; label: string;
  /** The date the bill should have arrived. */
  expectedOn: ISODate;
  /** Days past that date as of the day asked about (negative: still to come). */
  daysLate: number;
  /** Median of the last three bills, in the bill's currency, to accrue or compare against. */
  typicalAmount: string;
  lastNumber: string; lastDate: ISODate;
  confidence: "high" | "medium";
  /** Plain words for why this is listed. */
  basis: string;
}

const eligible = (i: Invoice) => !i.isCredit && !i.voided && i.extraction !== "mock" && i.source !== "demo" && !i.medical && !Number.isNaN(t(i.date));
const monthEnd = (period: string): ISODate => { const [y, m] = period.split("-").map(Number); return iso(Date.UTC(y, m, 0)); };

/**
 * Bills that should have arrived and have not. Without `period`: everything past its usual date plus a grace period, as of `asOf`.
 * With `period` ("YYYY-MM"): also everything that is due by the end of that month, so a month can be closed knowing what is still missing.
 */
export function expectedBills(invoices: readonly Invoice[], vendors: readonly Vendor[], asOf: ISODate, opts: { period?: string } = {}): ExpectedBill[] {
  const asOfT = t(asOf);
  if (Number.isNaN(asOfT)) return [];
  const horizon = opts.period && /^\d{4}-\d{2}$/.test(opts.period) ? t(monthEnd(opts.period)) : null;
  const off = new Set(vendors.filter((v) => v.monitoring && v.monitoring.enabled === false).map((v) => v.id));
  const ended = new Map(vendors.filter((v) => v.contract?.cancelledOn).map((v) => [v.id, v.contract!.cancelledOn!]));
  const groups = new Map<string, Invoice[]>();
  for (const i of invoices.filter(eligible)) { const k = `${i.vendorId}|${i.currency}`; groups.set(k, [...(groups.get(k) ?? []), i]); }
  const out: ExpectedBill[] = [];
  for (const list of groups.values()) {
    const v = list[0];
    if (off.has(v.vendorId)) continue;
    // A re-sent copy (same number and total) is one bill.
    const seen = new Set<string>();
    const bills = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt).filter((b) => { const k = `${b.number.trim().toLowerCase()}|${b.total}`; if (b.number.trim() && seen.has(k)) return false; seen.add(k); return true; });
    const fit = inferCadence(bills.map((b) => b.date));
    if (!fit) continue;
    const c = classOf(fit.cadence);
    const last = bills[bills.length - 1];
    if (Math.round((asOfT - t(last.date)) / DAY) > c.days * 4) continue; // long silent: the rhythm has stopped, which is a different question than a late bill
    const expectedOn = nextExpected(last.date, fit);
    const late = Math.round((asOfT - t(expectedOn)) / DAY);
    const dueByClose = horizon !== null && t(expectedOn) <= horizon;
    if (late <= c.grace && !dueByClose) continue;
    const cancelled = ended.get(v.vendorId);
    if (cancelled && cancelled <= expectedOn) continue;
    const amounts = bills.slice(-3).map((b) => toMinor(b.total, v.currency));
    const typical = [...amounts].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[Math.floor(amounts.length / 2)];
    const regular = fit.fit === fit.of && fit.of >= 3;
    out.push({
      vendorId: v.vendorId, vendorName: last.vendorName, currency: v.currency, cadence: fit.cadence, label: c.label, expectedOn, daysLate: late,
      typicalAmount: fromMinor(typical, v.currency), lastNumber: last.number, lastDate: last.date, confidence: regular ? "high" : "medium",
      basis: `${last.vendorName} has billed ${c.label} (${fit.fit} of ${fit.of} gaps fit${fit.skipped ? `, ${fit.skipped} skipped cycle${fit.skipped === 1 ? "" : "s"} ignored` : ""}). The last bill was ${last.date}, so the next was due around ${expectedOn}.`,
    });
  }
  return out.sort((a, b) => b.daysLate - a.daysLate || a.vendorName.localeCompare(b.vendorName));
}

/** The expected bills that matter for closing a month: due by its last day and not here yet. */
export const missingBeforeClose = (invoices: readonly Invoice[], vendors: readonly Vendor[], period: string, asOf: ISODate): ExpectedBill[] =>
  expectedBills(invoices, vendors, asOf, { period }).filter((b) => b.expectedOn <= monthEnd(period));
