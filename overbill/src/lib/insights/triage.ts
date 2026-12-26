import { invoiceSort } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { AppState, Invoice, ISODate } from "../types";

const NONE: ReadonlySet<string> = new Set();

/** Unpaid bills, plus paid ones that still have a finding nobody has decided (money can be asked back). */
const eligible = (state: AppState, flagged: ReadonlySet<string>) => state.invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided && (i.paymentStatus !== "paid" || flagged.has(i.id)));

/** Bills waiting for you: not approved, and whose snooze (if any) has ended. Those with something flagged come first. */
export function triageQueue(state: AppState, today: ISODate, flagged: ReadonlySet<string> = NONE): Invoice[] {
  return eligible(state, flagged).filter((i) => {
    const t = state.triage?.[i.id];
    return !t || (t.status === "snoozed" && (t.until ?? "") <= today);
  }).sort((a, b) => Number(flagged.has(b.id)) - Number(flagged.has(a.id)) || invoiceSort(a, b));
}

/** How far through them you are: decided means approved, or snoozed and not yet back. */
export function triageProgress(state: AppState, today: ISODate, flagged: ReadonlySet<string> = NONE): { done: number; total: number } {
  const total = eligible(state, flagged).length;
  return { done: total - triageQueue(state, today, flagged).length, total };
}
