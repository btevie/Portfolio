import { isDuplicateCopy } from "../audit/history";
import { D, str2 } from "../audit/money";
import { parseISO } from "../audit/normalize";
import { isSimulated } from "../evidence";
import type { Invoice, OutOfPocketPlan } from "../types";
import { addMonths } from "./radar";

export interface CapRow { invoice: Invoice; running: string; overCap: string }

/** Running out-of-pocket total across the chosen providers within one plan year. */
export function trackCap(invoices: Invoice[], plan: OutOfPocketPlan): { spent: string; remaining: string; rows: CapRow[] } {
  const end = addMonths(plan.yearStart, 12);
  const bills = invoices
    .filter((i) => plan.vendorIds.includes(i.vendorId) && i.currency === plan.currency && !i.isCredit && !isSimulated(i) && !i.voided && parseISO(i.date) !== null && i.date >= plan.yearStart && i.date < end)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)
    .filter((i, n, all) => !all.slice(0, n).some((o) => isDuplicateCopy(o, i)));
  const cap = D(plan.cap);
  let run = D(0);
  const rows = bills.map((invoice) => {
    const before = run;
    run = run.plus(D(invoice.total));
    const over = run.minus(before.gt(cap) ? before : cap);
    return { invoice, running: str2(run), overCap: str2(over.gt(0) ? over : D(0)) };
  });
  return { spent: str2(run), remaining: str2(cap.minus(run).gt(0) ? cap.minus(run) : D(0)), rows };
}
