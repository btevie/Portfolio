import { effectiveClassification, type Audits } from "./data/selectors";
import { isSimulated } from "./evidence";
import { emptyMedical, needsChecks } from "./medical-tracking";
import type { AppState } from "./types";

/** Unpaid bills the pay run calls "OK to pay": audited, nothing open, and medical checks done. */
export function clearedBillIds(state: AppState, audits: Audits): Set<string> {
  return new Set(state.invoices.filter((i) => {
    if (i.paymentStatus === "paid" || i.isCredit || isSimulated(i)) return false;
    const a = audits[i.id];
    if (!a || (i.medical && needsChecks(state.medicalBills?.[i.id] ?? emptyMedical()))) return false;
    return effectiveClassification(state, a, audits) === "CLEAR";
  }).map((i) => i.id));
}
