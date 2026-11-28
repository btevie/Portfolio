import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { createSeedState } from "./data/seed";
import { auditAll, dashboardMetrics, recoveryStats } from "./data/selectors";
import { D, formatMoney } from "./audit/money";
import { caseFigures } from "./recovery";
import { isSimulated } from "./evidence";

const state = createSeedState();
const audits = auditAll(state);
const invoices = state.invoices;

describe("accuracy: every finding the engine emits", () => {
  const findings = Object.values(audits).flatMap((a) => a.findings);
  it("has findings to check", () => expect(findings.length).toBeGreaterThan(0));
  it("amountAtRisk is a non-negative 2-decimal string, never above the invoice total (+tolerance for credits)", () => {
    for (const f of findings) {
      expect(f.amountAtRisk, f.id).toMatch(/^\d+\.\d{2}$/);
      const inv = invoices.find((i) => i.id === f.invoiceId)!;
      expect(D(f.amountAtRisk).lte(D(inv.total).abs()), `${f.id}: ${f.amountAtRisk} > ${inv.total}`).toBe(true);
    }
  });
  it("finding ids are unique and point at a real invoice", () => {
    const ids = findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const f of findings) expect(invoices.some((i) => i.id === f.invoiceId), f.id).toBe(true);
  });
  it("is deterministic: auditing twice gives identical output", () => {
    expect(JSON.stringify(auditAll(state))).toBe(JSON.stringify(audits));
  });
});

describe("accuracy: invoice arithmetic in the seed data", () => {
  it("each audited bill's lines, discounts, tax and total reconcile to the cent or the engine flags it", () => {
    for (const inv of invoices.filter((i) => !i.isCredit && !isSimulated(i))) {
      const lines = inv.lineItems.reduce((a, l) => a.plus(D(l.total)), new Decimal(0));
      const lineMath = inv.lineItems.every((l) => D(l.quantity).times(D(l.unitPrice)).minus(D(l.total)).abs().lte("0.01"));
      const expected = D(inv.subtotal).minus(D(inv.discounts)).plus(D(inv.fees)).plus(D(inv.taxAmount));
      const consistent = lines.minus(D(inv.subtotal)).minus(D(inv.fees)).abs().lte("0.01") && expected.minus(D(inv.total)).abs().lte("0.01") && lineMath;
      const flagged = audits[inv.id].findings.some((f) => f.ruleId === "arithmetic" || f.ruleId === "tax" || f.ruleId === "duplicate_line");
      expect(consistent || flagged, `${inv.vendorName} ${inv.number}: lines ${lines} sub ${inv.subtotal} total ${inv.total}`).toBe(true);
    }
  });
});

describe("accuracy: dashboard money equals the sum of its parts", () => {
  const cur = state.settings.currency;
  const m = dashboardMetrics(state, audits);
  it("recovered = sum of resolved amounts on recovered cases in that currency", () => {
    const hand = state.recovery.filter((r) => r.currency === cur).reduce((a, r) => a.plus(r.status === "recovered" ? caseFigures(r).resolved : 0), new Decimal(0));
    expect(m.recovered.toFixed(2)).toBe(hand.toFixed(2));
  });
  it("recoveryStats never counts a pending credit as received", () => {
    const s = recoveryStats(state.recovery, cur);
    const pending = state.recovery.filter((r) => r.currency === cur && r.status === "credit_issued").reduce((a, r) => a.plus(caseFigures(r).outstanding), new Decimal(0));
    expect(s.pendingCredit.toFixed(2)).toBe(pending.toFixed(2));
  });
});

describe("accuracy: money formatting", () => {
  it("uses each currency's own decimals and never drifts", () => {
    expect(formatMoney("1234.5", "EUR")).toBe("€1,234.50");
    expect(formatMoney("1234.5", "JPY")).toContain("1,235");
    expect(formatMoney("1.2345", "BHD")).toContain("1.235");
    expect(formatMoney("-0.005", "EUR")).not.toContain("NaN");
    expect(D("0.1").plus(D("0.2")).toFixed(2)).toBe("0.30");
  });
});

describe("accuracy: leading digit used by the Benford check", () => {
  it("reads the first significant digit, including amounts under 1", async () => {
    const { leadingDigit } = await import("./audit/forensics");
    expect(leadingDigit(new Decimal("0.05"))).toBe(5);
    expect(leadingDigit(new Decimal("0.99"))).toBe(9);
    expect(leadingDigit(new Decimal("1234.56"))).toBe(1);
    expect(leadingDigit(new Decimal("-87.10"))).toBe(8);
    expect(leadingDigit(new Decimal("0"))).toBeNull();
  });
});
