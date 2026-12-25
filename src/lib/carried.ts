/**
 * The unpaid balance a bill carries over from an earlier one. It is part of the amount due but never a charge of that bill, so it sits
 * beside `total` (which stays the bill's own charges, the figure every check and spend figure uses) and is added only to what is owed.
 */
import { D } from "./audit/money";
import { normalizeVendor } from "./audit/normalize";
import { balanceDue } from "./bill-ops";
import { owedBills } from "./data/selectors";
import type { Invoice } from "./types";

const group = (i: Invoice) => `${normalizeVendor(i.vendorName)}|${i.currency}`;
const after = (a: Invoice, b: Invoice) => a.date > b.date || (a.date === b.date && a.createdAt > b.createdAt);

/**
 * Carried money to add on top of the saved bills, by bill id. Nothing is counted twice: only the vendor's latest bill that carries a
 * balance speaks for it (it restates what earlier ones carried), and earlier bills still unpaid here are already counted on their own.
 */
export function carriedOwed(invoices: Invoice[]): Map<string, string> {
  if (!invoices.some((i) => i.carriedDue)) return new Map(); // most people have none: skip the duplicate grouping
  const open = owedBills(invoices).map((o) => o.bill);
  const out = new Map<string, string>();
  for (const b of open) {
    if (!b.carriedDue) continue;
    if (invoices.some((o) => o.carriedDue && !o.voided && !o.isCredit && group(o) === group(b) && after(o, b))) continue;
    const covered = open.filter((o) => group(o) === group(b) && after(b, o)).reduce((a, o) => a.plus(D(balanceDue(o))), D(0))
      // An earlier bill paid since this one was issued settled what it carries: asking again would pay it twice.
      .plus(invoices.filter((o) => !o.voided && !o.isCredit && o.paymentStatus === "paid" && !!o.paidOn && o.paidOn >= b.date && group(o) === group(b) && after(b, o)).reduce((a, o) => a.plus(D(o.total)), D(0)));
    const left = D(b.carriedDue).minus(covered);
    if (left.gt(0)) out.set(b.id, left.toFixed(Math.max(2, left.decimalPlaces())));
  }
  return out;
}

/** An amount with the bill's uncovered carried balance on top. */
export function plusCarried(amount: string, carried: Map<string, string>, id: string): string {
  const extra = carried.get(id);
  if (!extra) return amount;
  const sum = D(amount).plus(D(extra));
  return sum.toFixed(Math.max(2, sum.decimalPlaces()));
}
