import { DAY, parseISO } from "./audit/normalize";
import { localISODate } from "./parse-guards";
import type { ISODate } from "./types";

/**
 * One place for calendar-date maths. A bill's date, due date and a month's close are *calendar days* (YYYY-MM-DD), not instants:
 * they are compared as days, never as milliseconds in the viewer's timezone. Day arithmetic runs on UTC midnights, which have no
 * daylight-saving shift, so "30 days after 2026-03-01" is 2026-03-31 in every timezone. An instant (a saved timestamp) is turned
 * into a day once, on the person's own calendar, with `dayOf`.
 */

/** Today on the person's own calendar. `now` is injectable for tests. */
export const todayISO = (now: Date = new Date()): ISODate => localISODate(now);

/** The person's own calendar day of a moment (ISO timestamp, epoch ms or Date). "" when it cannot be read. */
export function dayOf(at: string | number | Date): ISODate {
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? "" : localISODate(d);
}

/** `date` plus `n` calendar days (n may be negative), or null when `date` is not a real calendar date. */
export function addDaysISO(date: ISODate, n: number): ISODate | null {
  const t = parseISO(date);
  return t === null || !Number.isFinite(n) ? null : new Date(t + Math.trunc(n) * DAY).toISOString().slice(0, 10);
}

/** Whole calendar days from `a` to `b` (positive when b is later), or null when either is not a real date. */
export function daysBetweenISO(a: ISODate, b: ISODate): number | null {
  const x = parseISO(a), y = parseISO(b);
  return x === null || y === null ? null : Math.round((y - x) / DAY);
}

/** Overdue means the due day is before today: a bill due today is not overdue until tomorrow. Unreadable dates are never overdue. */
export function isOverdueISO(due: ISODate, asOf: ISODate): boolean {
  const d = daysBetweenISO(due, asOf);
  return d !== null && d > 0;
}

/** Last day of a "YYYY-MM" period, or null when the period is not valid. */
export function periodEndISO(period: string): ISODate | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).toISOString().slice(0, 10) : null;
}

/** Which "YYYY-MM" close period a calendar date belongs to, or null for an unreadable date. */
export const periodOfISO = (date: ISODate): string | null => (parseISO(date) === null ? null : date.slice(0, 7));
