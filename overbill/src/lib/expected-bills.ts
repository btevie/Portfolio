import { D } from "./audit/money";
import { daysBetween, invoiceNumberBase, normalizeInvoiceNumber, normalizeVendor, parseISO } from "./audit/normalize";
import { isSimulated } from "./evidence";
import type { Invoice, ISODate } from "./types";

/**
 * Bills that should have arrived by now, worked out from each vendor's own history. Whole-day dates only: nothing here
 * touches money, and the same bills always give the same answer.
 *
 * Quiet by design. A vendor needs at least 3 bills with a steady rhythm before anything is expected; the rhythm is the
 * median gap, a bill is "late" only after a grace period, and a vendor silent for more than two cycles is treated as
 * gone rather than missing.
 */
export interface ExpectedBill {
  vendorId: string; vendorName: string; currency: string;
  /** "due_before_close": expected on or before the close date and not here yet. "overdue": past its date and grace. */
  state: "due_before_close" | "overdue";
  expectedOn: ISODate; daysLate: number; intervalDays: number; billCount: number;
  lastNumber: string; lastDate: ISODate; lastTotal: string;
}

const MIN_BILLS = 3, MIN_INTERVAL = 6, MAX_INTERVAL = 400;
const graceDays = (interval: number) => Math.min(21, Math.max(5, Math.round(interval * 0.2)));
const tolerance = (interval: number) => Math.max(3, Math.round(interval * 0.2));
const DAY = 86_400_000;
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const h = s.length >> 1; return s.length % 2 ? s[h] : Math.round((s[h - 1] + s[h]) / 2); };

export function expectedBills(invoices: Invoice[], asOf: ISODate, opts: { closeDate?: ISODate; skipVendorIds?: ReadonlySet<string> } = {}): ExpectedBill[] {
  const today = parseISO(asOf), close = opts.closeDate ? parseISO(opts.closeDate) : null;
  if (today === null) return [];
  const groups = new Map<string, Invoice[]>();
  for (const i of invoices) {
    if (i.isCredit || i.voided || isSimulated(i) || i.extraction === "mock" || parseISO(i.date) === null || opts.skipVendorIds?.has(i.vendorId)) continue;
    const k = `${i.vendorId}|${i.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const out: ExpectedBill[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => parseISO(a.date)! - parseISO(b.date)! || a.createdAt - b.createdAt);
    // A re-sent or re-suffixed copy (same base number, same total) is one bill, not a short gap.
    const bills = sorted.filter((b, n) => !sorted.slice(0, n).some((p) => {
      const base = invoiceNumberBase(b.number);
      return D(p.total).eq(D(b.total)) && Math.abs(daysBetween(parseISO(p.date)!, parseISO(b.date)!)) <= 45
        && ((base !== "" && base === invoiceNumberBase(p.number)) || (normalizeInvoiceNumber(p.number) !== "" && normalizeInvoiceNumber(p.number) === normalizeInvoiceNumber(b.number)));
    }));
    if (bills.length < MIN_BILLS) continue;
    const times = bills.map((b) => parseISO(b.date)!);
    const gaps = times.slice(1).map((t, n) => daysBetween(times[n], t));
    const interval = median(gaps);
    if (interval < MIN_INTERVAL || interval > MAX_INTERVAL) continue;
    const tol = tolerance(interval);
    const steady = gaps.filter((g) => Math.abs(g - interval) <= tol).length;
    if (steady < gaps.length * 0.75 || Math.abs(gaps[gaps.length - 1] - interval) > tol) continue; // not a steady rhythm, or it already broke
    const last = bills[bills.length - 1];
    const expectedAt = times[times.length - 1] + interval * DAY;
    const late = Math.floor((today - expectedAt) / DAY);
    const grace = graceDays(interval);
    if (late > interval * 2) continue; // silent for two cycles: likely cancelled, not missing
    const overdue = late > grace;
    const beforeClose = !overdue && close !== null && expectedAt <= close && today >= expectedAt - grace * DAY;
    if (!overdue && !beforeClose) continue;
    out.push({
      vendorId: last.vendorId, vendorName: last.vendorName, currency: last.currency,
      state: overdue ? "overdue" : "due_before_close", expectedOn: new Date(expectedAt).toISOString().slice(0, 10),
      daysLate: Math.max(0, late), intervalDays: interval, billCount: bills.length,
      lastNumber: last.number, lastDate: last.date, lastTotal: last.total,
    });
  }
  return out.sort((a, b) => (a.state === b.state ? 0 : a.state === "overdue" ? -1 : 1) || b.daysLate - a.daysLate || normalizeVendor(a.vendorName).localeCompare(normalizeVendor(b.vendorName)));
}

/** "every month", "every 2 weeks", "every 90 days": plain wording for the rhythm. */
export function intervalWords(days: number): string {
  if (days >= 27 && days <= 33) return "every month";
  if (days >= 6 && days <= 8) return "every week";
  if (days >= 13 && days <= 15) return "every 2 weeks";
  if (days >= 86 && days <= 95) return "every 3 months";
  if (days >= 360 && days <= 370) return "every year";
  return `every ${days} days`;
}
