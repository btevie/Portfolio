import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { parseStoredState } from "../data/validate-state";
import type { AuditFinding, Invoice, RecoveryRecord, Vendor } from "../types";
import { billCategory } from "./bills";
import { reviewCase } from "./case-clock";
import { PLAY_TONES, playbook } from "./playbooks";
import { buildProof, shareSummary } from "./proof";
import { lineRates, runScenario } from "./rate-sim";
import { billWatch, promoTariff } from "./watch";

const bill = (id: string, date: string, price: string, extra: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v", vendorName: "Secretco", number: `SC-${id}`, date, dueDate: date, currency: "EUR",
  lineItems: [{ id: `${id}-l1`, description: "Fibre internet plan", quantity: "1", unitPrice: price, total: price, kind: "item" }],
  subtotal: price, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: price, paymentStatus: "unpaid", source: "upload", createdAt: Date.parse(date), ...extra,
});
const tariff = promoTariff({ match: "fibre", currency: "EUR", promoPrice: "30", standardPrice: "50", ends: "2026-12-20" });
const vendor: Vendor = { id: "v", name: "Secretco", category: "Telecom", billing: "fixed", monitoring: { enabled: true, notify: true }, contract: { tariffs: [tariff as Exclude<typeof tariff, string>] } };
const history = [bill("a", "2026-10-01", "28"), bill("b", "2026-11-01", "30"), bill("c", "2026-12-01", "30")];

describe("bill watch", () => {
  const w = billWatch({ invoices: history, vendors: [vendor] }, "2026-12-06");
  it("flags creep against the first price", () => expect(w.creep[0]).toMatchObject({ pct: "7.1", extraPerBill: "2.00", steps: 1 }));
  it("projects the next bill after the promo ends", () => expect(w.cliffs[0]).toMatchObject({ daysLeft: 14, projectedTotal: "50.00", shock: "20.00" }));
  it("rejects a bad promo entry", () => expect(typeof promoTariff({ match: "x", currency: "EUR", promoPrice: "-1", standardPrice: "2", ends: "2026-12-20" })).toBe("string"));
  it("keeps an entered promo through a save and load", () => {
    const s = createSeedState();
    s.vendors[0] = { ...s.vendors[0], contract: vendor.contract };
    expect(parseStoredState(JSON.stringify(s))?.state.vendors[0].contract?.tariffs).toHaveLength(1);
  });
  it("refuses an unknown currency, which would drop the vendor on reload", () => expect(typeof promoTariff({ match: "x", currency: "euro", promoPrice: "1", standardPrice: "2", ends: "2026-12-20" })).toBe("string"));
  it("dates the shock on the first bill after the promo ends", () => {
    const later = { ...vendor, contract: { tariffs: [{ match: "fibre", currency: "EUR", tiers: [{ price: "50" }], promoPrice: "30", promoEnds: "2027-02-15" }] } };
    expect(billWatch({ invoices: history, vendors: [later] }, "2026-12-06").cliffs[0].nextBillDate! > "2027-02-15").toBe(true);
    expect(billWatch({ invoices: history, vendors: [later] }, "2026-12-06").cliffs[0].nextBillDate! < "2027-03-17").toBe(true);
  });
  it("ignores a promo that had already ended on the latest bill", () => {
    const old = { match: "fibre", currency: "EUR", tiers: [{ price: "99" }], promoPrice: "10", promoEnds: "2026-01-01" };
    const v2 = { ...vendor, contract: { tariffs: [old, ...vendor.contract!.tariffs!] } };
    expect(billWatch({ invoices: history, vendors: [v2] }, "2026-12-06").cliffs[0].projectedTotal).toBe("50.00");
  });
  it("classifies categories", () => {
    expect(billCategory(history[0], vendor)).toBe("telecom");
    expect(billCategory(bill("m", "2026-12-01", "1", { medical: true }))).toBe("medical");
  });
});

describe("rate simulator", () => {
  const inv = history[2];
  const rates = lineRates(inv, history, [], vendor);
  it("compares with earlier and tariff rates", () => expect(rates["c-l1"]).toMatchObject({ billed: "30", previous: "30", typical: "29", tariff: "30" }));
  it("reprices and scales usage", () => {
    expect(runScenario(inv, rates, vendor, { source: "typical", usagePct: "", custom: {} }).difference).toBe("1.00");
    expect(runScenario(inv, rates, vendor, { source: "billed", usagePct: "100", custom: {} }).invoice.total).toBe("60.00");
    expect(runScenario(inv, rates, vendor, { source: "billed", usagePct: "-200", custom: {} }).error).toBeTruthy();
  });
});

describe("proof", () => {
  const inv = bill("p", "2026-12-01", "30", { total: "35.00" });
  const proof = buildProof(inv, []);
  it("finds the sum that does not reproduce", () => expect(proof).toMatchObject({ failed: 1, checked: 4 }));
  it("shares no identifying detail", () => {
    const text = shareSummary({ category: "telecom", currency: "EUR", total: inv.total, questioned: "5", recovered: "0", proof, ruleNames: ["Arithmetic"] })!;
    for (const secret of ["Secretco", "SC-p", "Fibre", "2026"]) expect(text).not.toContain(secret);
    expect(shareSummary({ category: "medical", currency: "EUR", total: "1", questioned: "0", recovered: "0", proof, ruleNames: [] })).toBeNull();
  });
});

describe("playbooks", () => {
  it("never calls a price talk a dispute", () => {
    const p = playbook({ kind: "promo_cliff", category: "medical", vendorName: "S", sender: "A", detail: "Ends soon.", currency: "EUR" }, "firm");
    expect(`${p.subject} ${p.letter} ${p.script.join(" ")}`).not.toMatch(/disput|hold only|compare it/i);
  });
  it("writes a letter, script and checklist in each tone", () => {
    const all = PLAY_TONES.map((t) => playbook({ kind: "unexpected_fee", category: "telecom", vendorName: "Secretco", sender: "A", detail: "New fee.", amount: "5.00", currency: "EUR" }, t.id));
    expect(new Set(all.map((p) => p.letter)).size).toBe(3);
    for (const p of all) expect(p.script.length && p.cancellation.length).toBeTruthy();
  });
});

describe("case clock", () => {
  const rec: RecoveryRecord = {
    id: "r", vendorId: "v", vendorName: "Secretco", invoiceId: "c", findingId: "f", title: "t", amount: "10.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-12-01", updatedAt: "2026-12-01",
    events: [{ id: "e", at: "2026-12-01T10:00:00.000Z", kind: "disputed", text: "", date: "2026-12-01" }],
  };
  const finding = { id: "f", amountAtRisk: "10.00", evidence: ["x"] } as AuditFinding;
  it("runs the clocks and holds only the disputed part", () => {
    const v = reviewCase(rec, "2026-12-06", history[2], finding);
    expect(v.clocks.map((c) => [c.date, c.daysLeft])).toEqual([["2026-12-15", 9], ["2026-12-29", 23]]);
    expect(v.hold).toEqual({ disputed: "10.00", payNow: "20.00" });
    expect(v.completeness).toBe(75);
    expect(v.contradictions).toEqual([]);
  });
  it("counts a one-click dispute and other cases on the same bill", () => {
    const clicked: RecoveryRecord = { ...rec, events: [{ id: "s", at: "2026-12-02T10:00:00.000Z", kind: "status", text: "Status set to disputed", to: "disputed" }] };
    const v = reviewCase(clicked, "2026-12-06", history[2], finding, [clicked, { ...rec, id: "r2", amount: "5.00" }]);
    expect(v.contradictions).toEqual([]);
    expect(v.hold).toEqual({ disputed: "10.00", payNow: "15.00" });
  });
  it("reports contradictions", () => {
    const v = reviewCase({ ...rec, amount: "99.00", events: [] }, "2026-12-06", { ...history[2], paymentStatus: "paid" }, finding);
    expect(v.contradictions).toHaveLength(4);
  });
});
