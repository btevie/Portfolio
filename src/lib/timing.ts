import { DAY, parseISO } from "./audit/normalize";
import type { Invoice, ISODate } from "./types";

/**
 * Two different clocks. An invoice has an issue date and a due date: what the vendor set. A payment has its own days: when it was sent
 * (`paidOn`), when the bank or card showed it (`postedOn`) and when the money cleared (`settledOn`). A card charge or transfer can post
 * and settle days after it was sent, so a payment that left on time must never be called late, or unmatched, only because it landed after the due day.
 * Calendar days only; no amounts are touched here.
 */
export const SETTLEMENT_LAG_DAYS = 5;

export interface PaymentDays { /** Sent or initiated by the person. */ sent?: ISODate; /** Shown on the bank or card statement. */ posted?: ISODate; /** Cleared in the receiver's account. */ settled?: ISODate }
export type Timeliness = "on_time" | "lag_only" | "late" | "unknown";

const real = (d: ISODate | undefined): d is ISODate => !!d && parseISO(d) !== null;
const plus = (d: ISODate, n: number): ISODate => new Date((parseISO(d) ?? 0) + n * DAY).toISOString().slice(0, 10);

/** The first day the money was demonstrably on its way: sent, else posted. Settlement alone says when it arrived, not when it left. */
export const paymentStartDay = (d: PaymentDays): ISODate | null => (real(d.sent) ? d.sent : real(d.posted) ? d.posted : null);

/**
 * Was a payment in time for a due day?
 *  on_time   sent (or posted) by the last allowed day, and it arrived by then too, or arrival is unknown.
 *  lag_only  sent (or posted) by the last allowed day, but it arrived later: a settlement lag, not a late payment.
 *            Also a payment known only by its settlement day, when that falls within `lag` days after the last allowed day.
 *  late      the earliest evidence is after the last allowed day.
 *  unknown   no valid payment day at all, or no valid due day.
 */
export function timeliness(due: ISODate, d: PaymentDays, grace = 0, lag = SETTLEMENT_LAG_DAYS): Timeliness {
  if (!real(due)) return "unknown";
  const last = plus(due, Math.max(0, Math.trunc(grace)));
  const start = paymentStartDay(d);
  if (start) return start > last ? "late" : real(d.settled) && d.settled > last ? "lag_only" : "on_time";
  if (real(d.settled)) return d.settled <= last ? "on_time" : d.settled <= plus(last, Math.max(0, lag)) ? "lag_only" : "late";
  return "unknown";
}

/** A payment sent or posted within `lag` days before `asOf` and not yet cleared may simply still be in transit. */
export function inTransit(d: PaymentDays, asOf: ISODate, lag = SETTLEMENT_LAG_DAYS): boolean {
  const start = paymentStartDay(d);
  if (!start || real(d.settled) || !real(asOf)) return false;
  return start <= asOf && asOf <= plus(start, Math.max(0, lag));
}

/** What the bill itself says about its payment days. */
export const billPaymentDays = (i: Pick<Invoice, "paidOn" | "postedOn" | "settledOn">): PaymentDays => ({ sent: i.paidOn, posted: i.postedOn, settled: i.settledOn });

/**
 * Whether a bank or card row plausibly belongs to a bill. A charge can post any time between the issue date and a few days after the due
 * day, so a direct debit taken on the due date is not an orphan just because it is far from the issue date.
 */
export function postingFitsBill(bill: Pick<Invoice, "date" | "dueDate">, rowDay: ISODate, near = 7, lag = SETTLEMENT_LAG_DAYS): boolean {
  if (!real(bill.date) || !real(rowDay)) return false;
  const lo = plus(bill.date, -near), nearEnd = plus(bill.date, near);
  const hi = real(bill.dueDate) && bill.dueDate > nearEnd ? plus(bill.dueDate, lag) : nearEnd;
  return rowDay >= lo && rowDay <= hi;
}

/** Days from sending to arrival, or null when either is missing. Never negative. */
export function settlementLagDays(d: PaymentDays): number | null {
  const s = paymentStartDay(d);
  if (!s || !real(d.settled)) return null;
  return Math.max(0, Math.round(((parseISO(d.settled) ?? 0) - (parseISO(s) ?? 0)) / DAY));
}
