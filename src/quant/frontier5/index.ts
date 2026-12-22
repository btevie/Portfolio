/** Turns saved bills and vendor terms into the inputs of Levels 13–15. Read-only: nothing here creates or changes a finding. */
import { toCents } from "@/lib/quant/extreme/core";
import type { Invoice } from "@/lib/types";
import { vendorSeries } from "@/quant/frontier";
import { categoryCents, compositionShift, structuralDiff, type DriftLine } from "./compositionDrift";

export * from "./billProof";
export * from "./compositionDrift";
export * from "./escalationMatrix";
export * from "./fairSplit";
export * from "./tariffProof";

const driftLines = (inv: Invoice): DriftLine[] => inv.lineItems.map((l) => ({ description: l.description, cents: toCents(l.total), kind: l.kind, unitCents: toCents(l.unitPrice), quantity: l.quantity }));

/** This bill against the vendor's one before it, in the same currency. */
export function statementDrift(inv: Invoice, all: Invoice[]) {
  const prev = vendorSeries(inv, all).at(-2);
  if (!prev) return null;
  const a = driftLines(prev), b = driftLines(inv);
  return {
    previous: prev,
    shift: compositionShift(categoryCents(a, toCents(prev.taxAmount)), categoryCents(b, toCents(inv.taxAmount)), toCents(prev.total), toCents(inv.total)),
    diff: structuralDiff(a, b),
  };
}
