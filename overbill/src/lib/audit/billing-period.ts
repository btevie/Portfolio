import type { Invoice } from "../types";
import { D, Decimal, round2 } from "./money";
import { daysInMonth, isoOf, parsePeriod, type Period } from "./tactics/util";

const NOTE = "Billing period read from the bill:";
const LABELLED = /\b(?:(?:billing|service|statement|invoice|usage)\s+period|period\s+(?:covered|of\s+service)|factuurperiode|verbruiksperiode|leveringsperiode|periode|abrechnungszeitraum)\b/i;
/** Date ranges that are about the agreement, not about what this bill covers. */
const NOT_BILLING = /\b(promo\w*|contract|valid|offer|warranty|guarantee|geldig|looptijd|actie)\b/i;
const MAX_DAYS = 400;

/** The note a reader keeps when a bill's text states what period it covers: a labelled range, or the only range printed. */
export function billingPeriodNote(text: string): string | null {
  const found: { p: Period; labelled: boolean }[] = [];
  for (const line of text.split(/\r?\n/).slice(0, 600)) {
    if (line.length > 300 || NOT_BILLING.test(line)) continue;
    const p = parsePeriod(line);
    if (p && p.days <= MAX_DAYS) found.push({ p, labelled: LABELLED.test(line) });
  }
  const pool = found.some((f) => f.labelled) ? found.filter((f) => f.labelled) : found;
  const distinct = new Set(pool.map((f) => `${isoOf(f.p.start)} to ${isoOf(f.p.end)}`));
  return distinct.size === 1 ? `${NOTE} ${[...distinct][0]}.` : null;
}

/** Every later bill asks every earlier one, so each is read once. Bills are replaced, never edited. */
const periodCache = new WeakMap<Invoice, Period | null>();

/** What a saved bill covers: the period read from its text, else the one printed on its largest dated line. Null when none is printed. */
export function billingPeriod(inv: Invoice): Period | null {
  let hit = periodCache.get(inv);
  if (hit === undefined) periodCache.set(inv, (hit = readPeriod(inv)));
  return hit;
}

function readPeriod(inv: Invoice): Period | null {
  const note = inv.readNotes?.find((n) => n.startsWith(NOTE));
  if (note) return parsePeriod(note);
  let best: { p: Period; total: Decimal } | null = null;
  for (const l of inv.lineItems) {
    if (l.kind !== "item" || NOT_BILLING.test(l.description)) continue;
    const p = parsePeriod(l.description);
    if (p && p.days <= MAX_DAYS && (!best || D(l.total).gt(best.total))) best = { p, total: D(l.total) };
  }
  return best?.p ?? null;
}

/** A whole billing cycle of a given length class: a month (28–31 days), a quarter or a year. Part cycles are null. */
const cycle = (days: number) => (days >= 28 && days <= 31 ? "month" : days >= 89 && days <= 92 ? "quarter" : days >= 365 && days <= 366 ? "year" : null);

/**
 * What an earlier charge comes to over this bill's number of days, to the cent.
 *
 * Two whole cycles of the same kind (a 28-day and a 31-day month): a flat fee stays the same however long the month is, so it is restated
 * only when this bill's amount is exactly the earlier daily rate times the days. Otherwise it is compared as printed, and a rise stays a rise.
 *
 * A part cycle: vendors divide by the calendar month or by 30 days, so anything between those two readings counts as the same rate.
 */
export function comparableAmount(before: Decimal, then: Period, current: Decimal, now: Period): Decimal {
  if (then.days === now.days) return before;
  const byDays = round2(before.times(now.days).div(then.days));
  const a = cycle(then.days), b = cycle(now.days);
  if (a && a === b) return current.minus(byDays).abs().lte("0.01") ? byDays : before;
  const lengths = (p: Period, other: Period) => (cycle(p.days) === "month" ? [p.days, 30, ...(other.days < 28 ? [daysInMonth(other.start)] : [])] : [p.days]);
  const options = [byDays];
  for (const x of lengths(then, now)) for (const y of lengths(now, then)) options.push(round2(before.times(y).div(x)));
  const low = Decimal.min(...options), high = Decimal.max(...options);
  if (current.gte(low.minus("0.01")) && current.lte(high.plus("0.01"))) return current;
  return current.gt(high) ? high : low;
}
