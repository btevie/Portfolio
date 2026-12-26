/** Plain, unambiguous wording for dates, and the other reading of a day/month date. Pure and deterministic. */
import { parseISO } from "./audit/normalize";
import type { ISODate } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-05-04" -> "4 May 2026". The month is a word, so nobody has to guess day-first or month-first. Null when it is not a real date. */
export function spelledDate(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m && parseISO(iso.trim()) !== null ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}

/** The date with day and month swapped ("2026-05-04" -> "2026-04-05"), or null when only one reading is possible (day above 12, same, or not a date). */
export function otherReading(iso: string): ISODate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m || parseISO(iso.trim()) === null) return null;
  const a = Number(m[2]), b = Number(m[3]);
  if (a === b || a > 12 || b > 12) return null;
  const swapped = `${m[1]}-${String(b).padStart(2, "0")}-${String(a).padStart(2, "0")}`;
  return parseISO(swapped) !== null ? swapped : null;
}

export type TypedDate =
  | { kind: "empty" }
  | { kind: "ok"; iso: ISODate }
  | { kind: "ambiguous"; dayFirst: ISODate; monthFirst: ISODate }
  | { kind: "bad" };

const valid = (y: number, m: number, d: number): ISODate | null => {
  const v = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return parseISO(v) !== null ? v : null;
};

/**
 * What the person typed in a date box. ISO is exact. "25/11/2026" is unambiguous (25 cannot be a month). "04/05/2026" is
 * returned as ambiguous with both readings, never guessed. Two-digit years are not accepted.
 */
export function readTypedDate(raw: string): TypedDate {
  const t = raw.trim();
  if (!t) return { kind: "empty" };
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return parseISO(t) !== null ? { kind: "ok", iso: t } : { kind: "bad" };
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (!m) return { kind: "bad" };
  const a = Number(m[1]), b = Number(m[2]), y = Number(m[3]);
  const dayFirst = valid(y, b, a), monthFirst = valid(y, a, b);
  if (a === b) return dayFirst ? { kind: "ok", iso: dayFirst } : { kind: "bad" };
  if (dayFirst && monthFirst) return { kind: "ambiguous", dayFirst, monthFirst };
  const only = dayFirst ?? monthFirst;
  return only ? { kind: "ok", iso: only } : { kind: "bad" };
}

/**
 * Whole days from `asOf` to `due` (negative = overdue), or null when either is not a real YYYY-MM-DD date. Never falls back to the
 * browser's own date parser, which would read "05/11/2026" as May 11 in some places and 5 November in others.
 */
export function daysUntilDue(due: string, asOf: string): number | null {
  const a = parseISO(asOf), b = parseISO(due);
  return a === null || b === null ? null : Math.round((b - a) / 86_400_000);
}

/** "3 days overdue" / "Due today" / "Due in 5 days" / "No due date". One wording for every screen. */
export function dueWording(due: string, asOf: string): { text: string; late: boolean } {
  const days = daysUntilDue(due, asOf);
  if (days === null) return { text: "No due date", late: false };
  if (days < 0) return { text: `${-days} day${days === -1 ? "" : "s"} overdue`, late: true };
  return { text: days === 0 ? "Due today" : `Due in ${days} day${days === 1 ? "" : "s"}`, late: false };
}
