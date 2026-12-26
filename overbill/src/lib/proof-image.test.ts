import { describe, expect, it } from "vitest";
import { proofCardModel } from "./proof-image";
import { createSeedState } from "./data/seed";
import type { AppState, AuditFinding, Invoice } from "./types";

const base = createSeedState();
const state: AppState = { ...base, user: { id: "u1", name: "Mei Wong", email: "mei@example.com", company: "Wong Studio" } };
const inv: Invoice = { ...base.invoices.find((i) => i.id === "inv-stackly-4")!, number: "STK-5403" };
const f = (p: Partial<AuditFinding> = {}): AuditFinding => ({
  id: "f1", invoiceId: inv.id, ruleId: "arithmetic", classification: "LIKELY_ERROR", severity: "high", title: "Line total differs from quantity × price", explanation: "",
  expected: "€114.00", actual: "€124.00", difference: "€10.00", evidence: [], confidence: "high", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "12.10", ...p,
});
const all = (m: object) => Object.values(m).join(" | ");

describe("proofCardModel", () => {
  it("keeps the vendor and the exact figures", () => {
    expect(proofCardModel(state, inv, f(), { showNumber: false })).toMatchObject({ vendor: "Stackly Software", expected: "€114.00", billed: "€124.00", difference: "€10.00", medical: false });
  });
  it("hides the invoice number unless asked to show it", () => {
    expect(all(proofCardModel(state, inv, f(), { showNumber: false }))).not.toContain("STK-5403");
    expect(proofCardModel(state, inv, f(), { showNumber: true }).reference).toBe("Invoice STK-5403");
  });
  it.each(["Mei Wong", "Wong Studio", "mei@example.com", "NL91 ABNA 0417 1643 00", "+31 6 1234 5678"])("masks %s in the finding text", (secret) => {
    expect(all(proofCardModel(state, inv, f({ title: `Charged to ${secret}`, actual: `€124.00 ${secret}` }), { showNumber: false }))).not.toContain(secret);
  });
  it("says nothing about a bill marked medical beyond the figures", () => {
    const m = proofCardModel(state, { ...inv, medical: true, vendorName: "Harbor Oncology" }, f({ title: "Chemotherapy infusion billed twice" }), { showNumber: true });
    expect(m).toMatchObject({ medical: true, vendor: "Provider hidden", reference: "Invoice number hidden", title: "A charge on this bill needs checking" });
    expect(all(m)).not.toMatch(/Oncology|Chemotherapy|STK-5403/);
  });
});
