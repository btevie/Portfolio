import { invoiceSort } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { AppState, Invoice, ISODate } from "../types";

/** Unpaid bills you have not approved, and whose snooze (if any) has ended. */
export function triageQueue(state: AppState, today: ISODate): Invoice[] {
  return state.invoices.filter((i) => {
    if (i.isCredit || isSimulated(i) || i.paymentStatus === "paid") return false;
    const t = state.triage?.[i.id];
    return !t || (t.status === "snoozed" && (t.until ?? "") <= today);
  }).sort(invoiceSort);
}
