import { invoiceSort } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { AppState, Invoice, ISODate } from "../types";

/** Unpaid bills you have not approved, and whose snooze (if any) has ended. */
export function triageQueue(state: AppState, today: ISODate): Invoice[] {
  return state.invoices.filter((i) => {
    if (i.isCredit || isSimulated(i) || i.voided || i.paymentStatus === "paid") return false;
    const t = state.triage?.[i.id];
    return !t || (t.status === "snoozed" && (t.until ?? "") <= today);
  }).sort(invoiceSort);
}

/** How far through the unpaid bills you are: decided means approved, or snoozed and not yet back. */
export function triageProgress(state: AppState, today: ISODate): { done: number; total: number } {
  const total = state.invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided && i.paymentStatus !== "paid").length;
  return { done: total - triageQueue(state, today).length, total };
}
