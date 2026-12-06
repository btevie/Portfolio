import { D } from "./audit/money";
import { daysBetween, parseISO } from "./audit/normalize";
import { balanceDue } from "./bill-ops";
import { dedupeCopies } from "./data/selectors";
import { isSimulated } from "./evidence";
import { payTiming } from "./quant/pay-timing";
import type { Currency, Invoice, ISODate } from "./types";

/**
 * Safe-to-Spend: a forecast from a balance the person typed in, the bills these checks cleared, and renewals projected from
 * each vendor's own billing rhythm. No income is assumed. All money is exact decimal.
 */
const DAY = 86_400_000;
const iso = (ms: number): ISODate => new Date(ms).toISOString().slice(0, 10);
const ms = (d: ISODate) => parseISO(d) ?? 0;
export const addDays = (d: ISODate, n: number): ISODate => iso(ms(d) + n * DAY);

/** Calendar months, clamped to the month's end (31 Jan + 1 = 28/29 Feb). */
export function addMonths(d: ISODate, n: number): ISODate {
  const t = new Date(ms(d)), y = t.getUTCFullYear(), m = t.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m, Math.min(t.getUTCDate(), last)));
}

function easter(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return Date.UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
}

/** Weekends, plus the euro clearing (TARGET) holidays for EUR. Other currencies: weekends, 1 January and 25 December only. */
export function isBusinessDay(d: ISODate, currency: Currency = "EUR"): boolean {
  const t = new Date(ms(d)), wd = t.getUTCDay(), md = d.slice(5);
  if (wd === 0 || wd === 6 || md === "01-01" || md === "12-25") return false;
  if (currency !== "EUR") return true;
  const e = easter(t.getUTCFullYear());
  return md !== "05-01" && md !== "12-26" && t.getTime() !== e - 2 * DAY && t.getTime() !== e + DAY;
}
const roll = (d: ISODate, step: 1 | -1, c: Currency) => { let x = d; while (!isBusinessDay(x, c)) x = addDays(x, step); return x; };

/** The day to send a transfer so it clears `clearing` business days before `target`. `late` when that day has already passed. */
export function sendDay(target: ISODate, clearing: number, today: ISODate, currency: Currency): { date: ISODate; late: boolean } {
  let d = roll(target, -1, currency);
  for (let i = 0; i < clearing; i++) d = roll(addDays(d, -1), -1, currency);
  return d < today ? { date: roll(today, 1, currency), late: true } : { date: d, late: false };
}

export interface Cadence { key: string; vendorId: string; vendorName: string; currency: Currency; months: 1 | 3 | 12; last: Invoice; count: number }
const BANDS = [{ months: 1, lo: 20, hi: 40, min: 3 }, { months: 3, lo: 80, hi: 100, min: 3 }, { months: 12, lo: 350, hi: 380, min: 2 }] as const;

/** Vendors that bill on a steady monthly, quarterly or yearly rhythm. */
export function cadences(invoices: Invoice[]): Cadence[] {
  const groups = new Map<string, Invoice[]>();
  for (const { invoice: i } of dedupeCopies(invoices.filter((x) => !x.isCredit && !isSimulated(x) && parseISO(x.date) !== null))) {
    const k = `${i.vendorId}|${i.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const out: Cadence[] = [];
  for (const [key, list] of groups) {
    const s = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const gaps = s.slice(1).map((b, n) => daysBetween(ms(s[n].date), ms(b.date)));
    const band = BANDS.find((b) => s.length >= b.min && gaps.at(-1)! >= b.lo && gaps.at(-1)! <= b.hi && gaps.filter((g) => g >= b.lo && g <= b.hi).length >= Math.ceil(gaps.length * 0.6));
    if (!band) continue;
    const last = s.at(-1)!;
    out.push({ key, vendorId: last.vendorId, vendorName: last.vendorName, currency: last.currency, months: band.months, last, count: s.length });
  }
  return out;
}

export interface ShieldSettings { balance: string; buffer: string; clearingDays: number; horizonDays: number; /** Day the balance was typed in. */ asOf: ISODate; /** Cleared bills that were unpaid on that day: if marked paid since, they are still deducted. */ pending: string[]; /** What was still owed on each pending bill that day. Older saves lack it. */ due?: Record<string, string>; /** How much of each pending bill was already paid that day, so payment progress is measured from there even if the bill is corrected later. */ paidAt?: Record<string, string> }
export interface Outflow { date: ISODate; label: string; amount: string; kind: "bill" | "renewal" | "paid_since"; invoiceId?: string; late?: boolean; after: string; breach: boolean }
export interface Waterfall { events: Outflow[]; lowest: string; safeToSpend: string; firstBreach?: Outflow; scheduled: string; held: string; heldCount: number; lapsed: string[]; end: ISODate }

/** `cleared` holds the ids of unpaid bills the checks passed; other unpaid bills are reported as held and not scheduled. */
export function waterfall(invoices: Invoice[], cleared: Set<string>, s: ShieldSettings, currency: Currency, today: ISODate, paused: Set<string> = new Set()): Waterfall {
  const end = addDays(today, s.horizonDays);
  const real = invoices.filter((i) => i.currency === currency && !i.isCredit && !isSimulated(i));
  const unpaid = dedupeCopies(real.filter((i) => i.paymentStatus !== "paid")).map((g) => g.invoice);
  const events: Omit<Outflow, "after" | "breach">[] = [];
  const ok = unpaid.filter((i) => cleared.has(i.id));
  const timing = new Map(payTiming(ok, today).map((t) => [t.invoiceId, t.payOn]));
  for (const i of ok) {
    const send = sendDay(timing.get(i.id)!, s.clearingDays, today, currency);
    if (send.date <= end) events.push({ date: send.date, label: `${i.vendorName} ${i.number}`.trim(), amount: balanceDue(i), kind: "bill", invoiceId: i.id, late: send.late });
  }
  for (const i of real) {
    if (!s.pending.includes(i.id)) continue;
    const then = s.due?.[i.id], before = s.paidAt?.[i.id];
    if (before !== undefined) {
      // Payment progress since the balance was typed, measured on the bill as it is now (corrections included).
      const progress = (i.paymentStatus === "paid" ? D(i.total) : D(i.paidAmount ?? "0")).minus(D(before));
      if (progress.gt(0)) events.push({ date: today, label: `${i.vendorName} ${i.number} (marked paid since your balance)`, amount: progress.toFixed(2), kind: "paid_since", invoiceId: i.id });
      continue;
    }
    // Paid in full since: the whole amount owed on the day (or the bill, for older saves). Part-paid since: only the part paid, the rest is scheduled above.
    const amount = i.paymentStatus === "paid" ? (then ?? balanceDue(i)) : then !== undefined ? D(then).minus(balanceDue(i)).toFixed(2) : "0.00";
    if (D(amount).gt(0)) events.push({ date: today, label: `${i.vendorName} ${i.number} (marked paid since your balance)`, amount, kind: "paid_since", invoiceId: i.id });
  }
  const lapsed: string[] = [];
  for (const c of cadences(real)) {
    if (paused.has(c.key)) continue;
    if (addMonths(c.last.date, c.months) < addDays(today, -7)) { lapsed.push(c.vendorName); continue; }
    for (let n = 1; n <= 24; n++) {
      const expected = addMonths(c.last.date, c.months * n);
      if (expected > end) break;
      if (unpaid.some((i) => i.vendorId === c.vendorId && [i.date, i.dueDate].some((d) => parseISO(d) !== null && Math.abs(daysBetween(ms(d), ms(expected))) <= 12))) continue; // already on the books as a real bill
      const date = roll(expected < today ? today : expected, 1, currency);
      if (date <= end) events.push({ date, label: `${c.vendorName} (expected renewal)`, amount: c.last.total, kind: "renewal" });
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
  const buffer = D(s.buffer);
  let bal = D(s.balance), low = bal, total = D(0);
  const rows: Outflow[] = events.map((e) => {
    bal = bal.minus(e.amount); total = total.plus(e.amount);
    if (bal.lt(low)) low = bal;
    return { ...e, after: bal.toFixed(2), breach: bal.lt(buffer) };
  });
  const held = unpaid.filter((i) => !cleared.has(i.id));
  return { events: rows, lowest: low.toFixed(2), safeToSpend: low.minus(buffer).toFixed(2), firstBreach: rows.find((r) => r.breach), scheduled: total.toFixed(2), held: held.reduce((t, i) => t.plus(balanceDue(i)), D(0)).toFixed(2), heldCount: held.length, lapsed, end };
}
