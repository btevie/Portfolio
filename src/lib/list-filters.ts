/** The "period" and "minimum amount" filters on the invoice list. */
import { D } from "./audit/money";
import { parseISO } from "./audit/normalize";
import type { Invoice, ISODate } from "./types";

export const PERIODS = [{ value: "", label: "Any date" }, { value: "month", label: "This month" }, { value: "quarter", label: "This quarter" }, { value: "year", label: "This year" }] as const;

/** Relative to `asOf`, so a saved "This quarter" view moves with the calendar. An unknown period filters nothing. */
export function inPeriod(date: string, period: string, asOf: ISODate): boolean {
  if (period !== "month" && period !== "quarter" && period !== "year") return true;
  if (parseISO(date) === null) return false;
  if (date.slice(0, 4) !== asOf.slice(0, 4)) return false;
  const m = Number(date.slice(5, 7)), now = Number(asOf.slice(5, 7));
  return period === "year" || (period === "month" ? m === now : Math.ceil(m / 3) === Math.ceil(now / 3));
}

/** Strictly more than `min`, and only within `currency`: currencies are never compared with each other. */
export function overMinimum(i: Pick<Invoice, "total" | "currency">, min: string | null, currency: string): boolean {
  return min === null || (i.currency === currency && D(i.total).gt(D(min)));
}
