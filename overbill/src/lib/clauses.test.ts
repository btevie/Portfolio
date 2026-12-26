import { describe, expect, it } from "vitest";
import { contractRateRule } from "./audit/rules/contract";
import { unexpectedFeeRule } from "./audit/rules/fees";
import { DEFAULT_CONFIG, type AuditContext } from "./audit/types";
import { attachedProofs, vendorMemory } from "./case-proofs";
import { parseStoredState } from "./data/validate-state";
import { createSeedState } from "./data/seed";
import { hasPrivate, matcher, privateTerms } from "./redact";
import type { AppState, ContractRate, Invoice, RecoveryRecord, Vendor } from "./types";
import { billingProfiles } from "./vendor-profile";

const bill = (id: string, over: Partial<Invoice> = {}, price = "100.00", line = "Hosting", kind: "item" | "fee" = "item"): Invoice => ({ id, vendorId: "v", vendorName: "Acme", number: id, date: "2026-10-01", dueDate: "2026-10-31", currency: "EUR",
  lineItems: [{ id: "l1", description: line, quantity: "1", unitPrice: price, total: price, kind }], subtotal: price, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: price, paymentStatus: "unpaid", source: "upload", createdAt: 1, ...over });
const vendor: Vendor = { id: "v", name: "Acme", category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true } };
const ctx = (over: Partial<AuditContext> = {}): AuditContext => ({ today: "2026-12-15", invoices: [], contractRates: [], vendor, config: DEFAULT_CONFIG, ...over });
const rate = (id: string, unitPrice: string, over: Partial<ContractRate> = {}): ContractRate => ({ id, vendorId: "v", match: "hosting", unitPrice, unit: "month", currency: "EUR", ...over });

describe("time-bound clauses", () => {
  const rates = [rate("std", "100.00"), rate("promo", "80.00", { promo: true, validTo: "2026-10-31" })];
  it("applies the promo inside its window and the standard rate after it", () => {
    expect(contractRateRule(bill("a"), ctx({ contractRates: rates }))[0]).toMatchObject({ amountAtRisk: "20.00", title: expect.stringContaining("promo") });
    expect(contractRateRule(bill("b", { date: "2026-11-01" }), ctx({ contractRates: rates }))).toEqual([]);
  });
  it("flags only the part of a fee above the agreed limit, inside the rule's dates", () => {
    const v: Vendor = { ...vendor, contract: { feeRules: [{ id: "f", match: "admin", currency: "EUR", allowed: true, maxAmount: "5.00", validTo: "2026-10-31" }] } };
    const fee = (date: string, price: string) => unexpectedFeeRule(bill("a", { date }, price, "Admin fee", "fee"), ctx({ vendor: v }));
    expect(fee("2026-10-01", "5.00")).toEqual([]);
    expect(fee("2026-10-01", "7.50")[0].amountAtRisk).toBe("2.50");
    expect(fee("2026-11-01", "7.50").map((f) => f.id)).not.toContain("a:unexpected_fee:rule-f-l1");
  });
});

describe("billing profile", () => {
  it("names the bills behind terms, price, duplicate and post-cancellation drift", () => {
    const bills = [bill("a", { date: "2026-08-01", dueDate: "2026-08-31" }), bill("b", { date: "2026-09-01", dueDate: "2026-10-01" }), bill("c", { date: "2026-10-01", dueDate: "2026-10-15" }, "103.00"), bill("d", { date: "2026-10-03", dueDate: "2026-10-17" }, "103.00")];
    const [p] = billingProfiles({ ...vendor, contract: { cancelledOn: "2026-10-02" } }, bills);
    expect(p.items.map((x) => x.kind).sort()).toEqual(["after_cancel", "duplicate", "price", "terms"]);
    expect(p.items.find((x) => x.kind === "price")).toMatchObject({ invoiceIds: ["a", "c", "d"], text: expect.stringContaining("+3%") });
  });
});

describe("case proof, memory and redaction", () => {
  const record: RecoveryRecord = { id: "r", vendorId: "v", vendorName: "Acme", title: "t", amount: "20.00", currency: "EUR", status: "credit_issued", notes: "", createdAt: "2026-10-05", updatedAt: "2026-10-09", confirmedAmount: "20.00",
    proofs: [{ kind: "rate", id: "std" }, { kind: "bill", id: "gone" }], events: [{ id: "e", at: "2026-10-09T10:00:00Z", kind: "credit_issued", text: "Credit promised", amount: "20.00" }] };
  it("drops a proof whose record was deleted and remembers an unpaid promise", () => {
    const s = { invoices: [], vendors: [vendor], contractRates: [rate("std", "100.00")], recovery: [record] };
    expect(attachedProofs(s, record).map((p) => p.id)).toEqual(["std"]);
    expect(vendorMemory(s, "v", "EUR")).toMatchObject({ cases: 1, owed: "20.00", recovered: "0.00" });
    expect(vendorMemory(s, "v", "USD")).toBeNull();
  });
  it("keeps proofs, fee rules and hidden words through save and reload, and masks the words", () => {
    const base = createSeedState();
    const v0 = base.vendors[0];
    const s: AppState = { ...base, recovery: [{ ...record, vendorId: v0.id }], settings: { ...base.settings, redactTerms: ["KLANT-XYZ", "ab"] },
      vendors: [{ ...v0, contract: { feeRules: [{ id: "f", match: "admin", currency: "EUR", allowed: false }] } }, ...base.vendors.slice(1)] };
    const back = parseStoredState(JSON.stringify(s))!.state;
    expect(back.recovery[0].proofs).toHaveLength(2);
    expect(back.vendors[0].contract?.feeRules).toHaveLength(1);
    expect(back.settings.redactTerms).toEqual(["KLANT-XYZ"]);
    expect(hasPrivate("ref KLANT-XYZ", matcher(privateTerms(back)))).toBe(true);
  });
});
