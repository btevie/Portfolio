/**
 * Pre-payment timing flag. A bill that lands in the last days of a month, or just before a holiday, is the classic moment for a rushed
 * approval, so it is held until the person confirms it is expected. Pure calendar arithmetic on ISO dates; no clock, no network.
 * Only fixed-date holidays are built in (regional and moving ones are not guessed); extra dates can be passed in.
 */
import { daysBetween, parseISO } from "../audit/normalize";
import type { ApState, Invoice, ISODate } from "../types";

export const RUSH_DAYS_BEFORE_HOLIDAY = 3;
export const RUSH_DAYS_BEFORE_MONTH_END = 1;
/** Month-day of widely observed fixed-date holidays. */
export const FIXED_HOLIDAYS: Record<string, string> = { "01-01": "New Year's Day", "05-01": "1 May", "12-25": "Christmas Day", "12-26": "Boxing Day" };

export interface RushFlag { kind: "holiday" | "month_end"; /** The day it arrived. */ arrived: ISODate; /** The holiday or month-end day it sits in front of. */ target: ISODate; label: string; headline: string; sig: string }

const iso = (y: number, m: number, d: number): ISODate => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
export const monthEnd = (d: ISODate): ISODate => { const [y, m] = d.split("-").map(Number); return iso(y, m + 1, 0); };

/** The day a bill reached the person: when Overbill read it if known, else the bill date. */
export const arrivalOf = (inv: Pick<Invoice, "date" | "integrity">): ISODate => {
  const at = inv.integrity?.ingestedAt?.slice(0, 10);
  return at && parseISO(at) !== null ? at : inv.date;
};

/** The rush window the arrival day falls in, or null. A holiday outranks month end. `holidays` adds your own dates (YYYY-MM-DD). */
export function rushWindow(arrived: ISODate, holidays: readonly ISODate[] = []): RushFlag | null {
  const a = parseISO(arrived);
  if (a === null) return null;
  const year = Number(arrived.slice(0, 4));
  const days: [ISODate, string][] = [
    ...[year, year + 1].flatMap((y) => Object.entries(FIXED_HOLIDAYS).map(([md, name]) => [`${y}-${md}`, name] as [ISODate, string])),
    ...holidays.map((h) => [h, "a holiday"] as [ISODate, string]),
  ];
  let best: [ISODate, string, number] | null = null;
  for (const [d, name] of days) {
    const t = parseISO(d);
    if (t === null) continue;
    const n = daysBetween(a, t);
    if (n >= 0 && n <= RUSH_DAYS_BEFORE_HOLIDAY && (!best || n < best[2])) best = [d, name, n];
  }
  if (best) {
    const [target, name, n] = best;
    return { kind: "holiday", arrived, target, label: name, headline: `Arrived ${n === 0 ? "on" : `${n} day${n === 1 ? "" : "s"} before`} ${name} (${target}): confirm it is expected before paying.`, sig: `holiday:${arrived}:${target}` };
  }
  const end = monthEnd(arrived), left = daysBetween(a, parseISO(end) ?? a);
  if (left <= RUSH_DAYS_BEFORE_MONTH_END) return { kind: "month_end", arrived, target: end, label: "month end", headline: `Arrived at month end (${arrived}): confirm it is expected before paying.`, sig: `month_end:${arrived}:${end}` };
  return null;
}

/** The timing flag for one bill, or null for a paid bill, a credit note, a bill with no readable date, or one the person already confirmed. */
export function timingFlag(inv: Invoice, ap: ApState | undefined, holidays: readonly ISODate[] = []): (RushFlag & { confirmed: boolean }) | null {
  if (inv.isCredit || inv.paymentStatus === "paid") return null;
  const f = rushWindow(arrivalOf(inv), holidays);
  return f ? { ...f, confirmed: ap?.timingOk?.[inv.id]?.sig === f.sig } : null;
}

/** True when this bill still needs the person's confirmation for its arrival timing. */
export const timingHeld = (f: ReturnType<typeof timingFlag>): boolean => !!f && !f.confirmed;

/**
 * Everything to confirm before payment is approved: changed bank details and rush timing. `bank` is the drift result for the bill
 * (see payee-drift); each item says whether the person has already confirmed it.
 */
export interface PrepayItem { kind: "bank" | "timing"; headline: string; confirmed: boolean }
export function prePaymentItems(inv: Invoice, ap: ApState | undefined, bank?: { hold: boolean; cleared: boolean; headline: string } | null, holidays: readonly ISODate[] = []): PrepayItem[] {
  const out: PrepayItem[] = [];
  if (bank?.hold) out.push({ kind: "bank", headline: bank.headline, confirmed: bank.cleared });
  const t = timingFlag(inv, ap, holidays);
  if (t) out.push({ kind: "timing", headline: t.headline, confirmed: t.confirmed });
  return out;
}
