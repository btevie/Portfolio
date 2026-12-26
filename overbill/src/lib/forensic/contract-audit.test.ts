import { describe, expect, it } from "vitest";
import { bill, line } from "../pro/fixtures";
import type { ContractTerms, Vendor } from "../types";
import { auditContract } from "./contract-audit";
import { bandsText, capsText, parseBands, parseCaps } from "./terms-text";

const vendor = (contract?: Vendor["contract"]): Vendor => ({ id: "v-t", name: "Test Vendor BV", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false }, contract });
const terms = (t: Partial<ContractTerms> = {}): ContractTerms => ({ currency: "EUR", ...t });
const b = (id: string, date: string, unit: string, qty = "10", desc = "Hosting") => bill({ id, date, lineItems: [line(desc, qty, unit, (Number(unit) * Number(qty)).toFixed(2))], total: (Number(unit) * Number(qty)).toFixed(2) });

describe("rate ceilings", () => {
  it("flags a unit price above the cap with exact minor-unit overage", () => {
    const r = auditContract(vendor(), terms({ caps: [{ id: "c1", match: "hosting", maxUnitPrice: "1.50" }] }), [b("a", "2026-11-01", "2.00")]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "rate_cap", expectedMinor: "1500", actualMinor: "2000", overMinor: "500", currency: "EUR" });
  });
  it("is silent at or under the cap, outside validity, or in another currency", () => {
    const t = terms({ caps: [{ id: "c1", match: "hosting", maxUnitPrice: "2.00", validTo: "2026-06-30" }] });
    expect(auditContract(vendor(), t, [b("a", "2026-11-01", "2.50")])).toEqual([]);
    expect(auditContract(vendor(), terms({ caps: [{ id: "c1", match: "hosting", maxUnitPrice: "2.00" }] }), [b("a", "2026-11-01", "2.00")])).toEqual([]);
    expect(auditContract(vendor(), terms({ currency: "USD", caps: [{ id: "c1", match: "hosting", maxUnitPrice: "1.00" }] }), [b("a", "2026-11-01", "2.00")])).toEqual([]);
  });
  it("handles sub-cent unit prices without float drift", () => {
    const inv = bill({ id: "k", lineItems: [line("Electricity kWh", "1000", "0.2800", "280.00")], total: "280.00" });
    const r = auditContract(vendor(), terms({ caps: [{ id: "c", match: "electricity", maxUnitPrice: "0.2754" }] }), [inv]);
    expect(r[0].overMinor).toBe("460"); // 1000 × 0.0046 = 4.60
  });
});

describe("volume bands", () => {
  it("applies the highest band the quantity reaches", () => {
    const t = terms({ bands: [{ id: "b1", match: "seat", fromQty: "10", maxUnitPrice: "9.00" }, { id: "b2", match: "seat", fromQty: "100", maxUnitPrice: "7.00" }] });
    const r = auditContract(vendor(), t, [b("a", "2026-11-01", "8.00", "150", "Seat licence")]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "tier_cap", overMinor: "15000", expectedMinor: "105000" }); // 150 × (8 − 7)
    expect(auditContract(vendor(), t, [b("a", "2026-11-01", "8.00", "50", "Seat licence")])).toEqual([]); // band 1 allows 9.00
  });
});

describe("escalation limit", () => {
  it("compares with the same item at least a year earlier", () => {
    const t = terms({ escalation: { maxPct: "3" } });
    const r = auditContract(vendor(), t, [b("old", "2025-10-01", "100.00", "1"), b("new", "2026-11-01", "110.00", "1")]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "escalation", invoiceId: "new", expectedMinor: "10300", overMinor: "700" });
    expect(r[0].baseline).toMatchObject({ kind: "prior_invoice", ref: "old", date: "2025-10-01" });
  });
  it("allows a rise inside the limit and ignores bills with no year-old baseline", () => {
    const t = terms({ escalation: { maxPct: "3" } });
    expect(auditContract(vendor(), t, [b("old", "2025-10-01", "100.00", "1"), b("new", "2026-11-01", "103.00", "1")])).toEqual([]);
    expect(auditContract(vendor(), t, [b("old", "2026-06-01", "100.00", "1"), b("new", "2026-11-01", "150.00", "1")])).toEqual([]);
  });
});

describe("per-bill maximum", () => {
  it("flags a bill over the agreed maximum", () => {
    const r = auditContract(vendor(), terms({ maxInvoiceTotal: "500" }), [b("a", "2026-11-01", "60.00", "10")]);
    expect(r[0]).toMatchObject({ kind: "invoice_cap", expectedMinor: "50000", actualMinor: "60000", overMinor: "10000" });
  });
});

describe("notice windows", () => {
  const c = { renewalDate: "2026-10-01", noticeDays: 30 };
  const after = [b("n", "2026-10-05", "100.00", "1")];
  it("billed after valid notice is a claim for the whole bill", () => {
    const r = auditContract(vendor(c), terms({ noticeGivenOn: "2026-08-15" }), after);
    expect(r[0]).toMatchObject({ kind: "billed_after_notice", severity: "high", overMinor: "10000" });
  });
  it("a stale renewal date with several later monthly bills does not flag the old first bill", () => {
    const bills = ["2026-02-01", "2026-03-01", "2026-04-01"].map((d) => b(d, d, "100.00", "1"));
    const r = auditContract(vendor({ renewalDate: "2026-01-01", noticeDays: 30 }), terms({ noticeGivenOn: "2025-11-01" }), bills);
    expect(r.filter((x) => x.kind === "billed_after_notice")).toHaveLength(0);
  });
  it("late notice and missing notice are reported without a claim", () => {
    expect(auditContract(vendor(c), terms({ noticeGivenOn: "2026-09-10" }), after)[0]).toMatchObject({ kind: "notice_late", overMinor: "0" });
    expect(auditContract(vendor(c), undefined, after)[0]).toMatchObject({ kind: "notice_missed", overMinor: "0" });
  });
  it("says nothing before the renewal date, and skips credits and voided bills", () => {
    expect(auditContract(vendor(c), undefined, [b("p", "2026-09-05", "100.00", "1")])).toEqual([]);
    expect(auditContract(vendor(c), undefined, [{ ...after[0], isCredit: true }, { ...after[0], id: "v", voided: { on: "2026-10-06" } }])).toEqual([]);
  });
});

describe("terms text", () => {
  it("round-trips ceilings and bands and reports bad lines", () => {
    const caps = parseCaps("hosting = 0.10\nnonsense");
    expect(caps.caps).toEqual([{ id: "cap-1", match: "hosting", maxUnitPrice: "0.10" }]);
    expect(caps.bad).toEqual(["nonsense"]);
    const t = terms({ bands: parseBands("seat >= 100 = 7.00").bands, caps: caps.caps });
    expect(bandsText(t)).toBe("seat >= 100 = 7.00");
    expect(capsText(t)).toBe("hosting = 0.10");
  });
});
