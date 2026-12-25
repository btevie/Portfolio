/**
 * Several vendors changing how long a bill covers, or how often they bill, at the same moment and in the same direction.
 * One vendor doing it has its own explanation; three at once points to something on your side of the books (a changed import,
 * a card or date setting) or to a coordinated change worth a look. A flag for a person, with no money attached.
 */
import { periodsOf } from "../audit/tactics/util";
import type { Invoice } from "../types";
import { billsByVendor, dayDiff, make, type ReconFinding } from "./common";

/** A change of at least this share and this many days counts; calendar months alone (28 to 31) never do. */
export const WINDOW_CHANGE_PCT = 20, WINDOW_CHANGE_DAYS = 4;
export const CLUSTER_DAYS = 10, MIN_VENDORS = 3, MIN_EARLIER = 3;

export interface WindowShift { bill: Invoice; direction: "shorter" | "longer"; usual: number; now: number; what: "service period" | "gap between bills" }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** The newest bill of one vendor, when its window differs from that vendor's usual one. */
function latestShift(bills: Invoice[]): WindowShift | null {
  const last = bills.at(-1)!;
  const span = (b: Invoice) => { const p = periodsOf(b); return p.length ? median(p.map((x) => x.p.days)) : null; };
  const gaps = bills.slice(1).map((b, i) => dayDiff(bills[i].date, b.date));
  const periods = bills.slice(0, -1).map(span).filter((d): d is number => d !== null);
  const own = span(last);
  for (const [what, now, earlier] of [["service period", own, periods], ["gap between bills", gaps.at(-1) ?? null, gaps.slice(0, -1)]] as const) {
    if (now === null || now <= 0 || earlier.length < MIN_EARLIER) continue;
    const usual = median([...earlier]), diff = now - usual;
    if (Math.abs(diff) >= WINDOW_CHANGE_DAYS && Math.abs(diff) * 100 >= usual * WINDOW_CHANGE_PCT) return { bill: last, direction: diff < 0 ? "shorter" : "longer", usual, now, what };
  }
  return null;
}

export function coMovementFindings(invoices: Invoice[]): ReconFinding[] {
  const shifts = [...billsByVendor(invoices).values()].flatMap((b) => latestShift(b) ?? []);
  const out: ReconFinding[] = [];
  for (const direction of ["shorter", "longer"] as const) {
    const list = shifts.filter((s) => s.direction === direction).sort((a, b) => a.bill.date.localeCompare(b.bill.date) || a.bill.id.localeCompare(b.bill.id));
    for (let i = 0; i < list.length; ) {
      const group = list.slice(i).filter((s) => dayDiff(list[i].bill.date, s.bill.date) <= CLUSTER_DAYS);
      const vendors = new Set(group.map((s) => s.bill.vendorId)).size;
      if (vendors < MIN_VENDORS) { i++; continue; }
      const first = group[0].bill;
      out.push(make(null, { key: `${direction}:${first.id}`, vendorId: "", vendorName: `${vendors} vendors`, date: first.date, currency: first.currency, kind: "window_comovement", severity: "medium",
        title: `${vendors} vendors moved to ${direction} billing windows at once`, detail: `Within ${CLUSTER_DAYS} days of ${first.date}.`, expected: "Vendors changing independently", actual: `${vendors} changes together`, amount: "0.00",
        evidence: group.map((s) => `${s.bill.vendorName} ${s.bill.number}: ${s.what} ${s.now} days, usually ${s.usual}`), uncertainty: "Holidays, a year end or bills added late in one batch can line changes up by chance." }));
      i += group.length;
    }
  }
  return out;
}
