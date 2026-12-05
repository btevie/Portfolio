import { describe, expect, it } from "vitest";
import { monthlySpend } from "./analytics";
import { applyEdit, carryEdits } from "./bill-ops";
import { createSeedState } from "./data/seed";
import { auditAll, dashboardMetrics } from "./data/selectors";
import type { Invoice } from "./types";

const bill = (o: Partial<Invoice> = {}): Invoice => ({
  id: "a", vendorId: "v-northwind", vendorName: "Northwind Hosting", number: "NW-900", date: "2026-10-01", dueDate: "2026-10-15", currency: "EUR",
  lineItems: [], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o,
});
const line = (id: string) => ({ id, description: "Exam", quantity: "1", unitPrice: "26.64", total: "26.64", kind: "item" as const });

describe("credits on a re-sent copy", () => {
  it("counts a credit linked to the copy that is not shown", () => {
    const state = createSeedState();
    state.invoices = [bill(), bill({ id: "b", createdAt: 2 }), bill({ id: "c", number: "CR-1", total: "30.00", isCredit: true, createdAt: 3 })];
    state.credits = [{ creditId: "c", relatedInvoiceId: "a", events: [] }] as unknown as typeof state.credits;
    expect(monthlySpend(state.invoices, {}, {}, state.credits)[0].months[0].total).toBe(70);
    expect(dashboardMetrics(state, auditAll(state)).monthly.at(-1)!.total).toBe(70);
  });
});

describe("corrections on repeated lines", () => {
  it("carries each onto the line in the same position", () => {
    const older = applyEdit(bill({ lineItems: [line("o1"), line("o2")] }), "line:o2:unitPrice", "20.00", "2026-12-05");
    const out = carryEdits(older, bill({ id: "n", lineItems: [line("n1"), line("n2")] }));
    expect(out.lineItems.map((l) => l.unitPrice)).toEqual(["26.64", "20.00"]);
  });
});
