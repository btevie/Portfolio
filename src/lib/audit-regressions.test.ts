import { describe, expect, it, beforeEach } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll, dashboardMetrics, effectiveClassification, findingTotals, invoiceExposure, isOpen } from "./data/selectors";
import { parseStoredState } from "./data/validate-state";
import { actions, getSnapshotState, setRepository } from "./data/store";
import type { AppState, Invoice } from "./types";

const bill = (n: number, fee: boolean): Invoice => ({
  id: `q${n}`, vendorId: "vz", vendorName: "Zed", number: `Z${n}`, date: `2026-0${n}-01`, dueDate: `2026-0${n}-20`, currency: "EUR",
  lineItems: [{ id: `q${n}a`, description: "Hosting", quantity: "1", unitPrice: "2000", total: "2000", kind: "item" }, ...(fee ? [{ id: `q${n}f`, description: "Admin fee", quantity: "1", unitPrice: "99", total: "99", kind: "fee" as const }] : [])],
  subtotal: "2000", discounts: "0", fees: fee ? "99" : "0", taxAmount: "0", total: fee ? "2099" : "2000", paymentStatus: "unpaid", source: "upload", createdAt: n,
});
const fixture = (): AppState => ({ ...createSeedState(), recovery: [], decisions: {}, vendors: [{ id: "vz", name: "Zed", category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true } }], invoices: [bill(1, false), bill(2, false), bill(3, false), bill(4, true)] });

describe("audit regressions", () => {
  beforeEach(() => setRepository({ load: () => ({ state: fixture(), dropped: 0 }), save: () => true, clear: () => {} }));

  it("counts one new fee once", () => {
    const a = auditAll(fixture());
    expect(invoiceExposure(a.q4.findings, "2099").toFixed(2)).toBe("99.00");
  });

  it("a fee suppressed by an identical dismissal is dismissed everywhere, and can be reopened", () => {
    const s = fixture();
    s.invoices.push({ ...bill(4, true), id: "q5", vendorId: "vz", number: "Z5", date: "2026-05-01", createdAt: 5 });
    const a = auditAll(s);
    const first = a.q4.findings.find((f) => f.ruleId === "unexpected_fee" && !f.id.includes("barrier"))!;
    const twin = { ...first, id: "q5:unexpected_fee:twin", invoiceId: "q5" }; // same vendor, label and amount on a later bill
    a.q5 = { ...a.q5, findings: [twin] };
    s.decisions = { [first.id]: "dismissed" };
    expect(isOpen(s, twin, a)).toBe(false);
    expect(findingTotals(s, [twin], "2099", a).dismissedCount).toBe(1);
    expect(isOpen({ ...s, decisions: { ...s.decisions, [twin.id]: "open" } }, twin, a)).toBe(true);
    for (const i of dashboardMetrics(s, a).needsReview) expect(effectiveClassification(s, a[i.id], a)).not.toBe("CLEAR");
  });

  it("over-long text does not make records vanish on reload", () => {
    actions.addRecovery({ vendorId: "vz", vendorName: "Zed", title: "t".repeat(400), amount: "1.00", currency: "EUR", notes: "n".repeat(6000) });
    actions.addContractRate({ vendorId: "vz", match: "m".repeat(300), unitPrice: "1.00", unit: "u".repeat(80), currency: "EUR" });
    actions.updateUser({ name: "x".repeat(300) });
    actions.updateVendor("vz", { contract: { noticeDays: 999 } });
    const back = parseStoredState(JSON.stringify(getSnapshotState()))!;
    expect(back.dropped).toBe(0);
    expect(back.state.user.name).toHaveLength(200);
  });

  it("Delete all data also removes the medical plan and remembered exceptions", async () => {
    actions.setMedicalPlan({ year: 2026, currency: "EUR", deductible: "100.00" });
    actions.addVendorException("vz", "unexpected_fee", "private note");
    await actions.clearAll();
    expect(getSnapshotState().medicalPlan).toBeUndefined();
    expect(getSnapshotState().settings.exceptions).toEqual([]);
  });
});
