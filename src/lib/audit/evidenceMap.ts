import type { RecoveryRecord } from "../types";
import type { EventInput } from "../recovery";
import type { Milestone } from "./evidenceTimeline";

const cents = (a?: string) => (a && /^\d+(\.\d{1,2})?$/.test(a) ? Math.round(Number(a) * 100) : undefined);

/** Which recovery-case events belong on the evidence timeline: contacting the vendor, and a promise from it. A counter-offer is not a promise. */
export function milestoneFromEvent(r: RecoveryRecord, e: EventInput): Milestone | null {
  const base = { vendorId: r.vendorId, ...(r.invoiceId ? { invoiceId: r.invoiceId } : {}), currency: r.currency };
  if (e.kind === "contacted") return { ...base, kind: "dispute_sent", summary: e.text.trim() || `Contacted ${r.vendorName} about "${r.title}"`, amountCents: cents(r.amount) };
  if (e.kind === "promise") return { ...base, kind: "vendor_promise", summary: e.text?.trim() || `${r.vendorName} promised a refund or credit for "${r.title}"`, amountCents: cents(e.amount), ...(e.reference?.trim() ? { reference: e.reference.trim().slice(0, 80) } : {}), ...(e.date ? { promisedBy: e.date } : {}) };
  return null;
}
