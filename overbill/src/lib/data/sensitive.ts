import type { AppState } from "@/lib/types";

/** What turns the lock on by itself: a medical bill of the person's own. Sample data never does. */
export function hasSensitiveData(s: Pick<AppState, "invoices" | "medicalBills">): boolean {
  return s.invoices.some((i) => i.source !== "demo" && (i.medical === true || s.medicalBills?.[i.id] !== undefined));
}
