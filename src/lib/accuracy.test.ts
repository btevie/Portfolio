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

describe("accuracy: credit notes and confirmed overcharges never distort spend or baselines", () => {
  const mk = (id: string, month: string, total: string, extra: Partial<(typeof invoices)[number]> = {}) => ({
    ...invoices[0], id, vendorId: "v-acc", vendorName: "Accuracy Vendor", number: `ACC-${id}`, date: `2026-${month}-01`, dueDate: `2026-${month}-28`, createdAt: Number(month),
    lineItems: [{ id: `${id}-l`, description: "Plan", quantity: "1", unitPrice: total, total, kind: "item" as const }], subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, isCredit: false, extraction: "text" as const, source: "upload" as const, ...extra,
  });
  const vendor = { ...state.vendors[0], id: "v-acc", name: "Accuracy Vendor", billing: "fixed" as const };
  const withBills = (list: ReturnType<typeof mk>[], extra: Partial<typeof state> = {}) => ({ ...state, vendors: [vendor], invoices: list, recovery: [], credits: [], decisions: {}, ...extra });

  it("a bill reversed by an equal credit note adds nothing to the vendor average", async () => {
    const { vendorStats } = await import("./data/selectors");
    const bills = [mk("a1", "01", "100.00"), mk("a2", "02", "200.00"), mk("a3", "03", "100.00"), mk("a4", "04", "100.00")];
    const credit = mk("a5", "02", "200.00", { isCredit: true, number: "CN-1", createdAt: 20 });
    const plain = withBills(bills), netted = withBills([...bills, credit]);
    expect(vendorStats(plain, auditAll(plain))[0].average?.toFixed(2)).toBe("133.33");
    expect(vendorStats(netted, auditAll(netted))[0].average?.toFixed(2)).toBe("100.00");
  });
  it("a confirmed overcharge does not become the vendor's new normal", async () => {
    const { vendorStats } = await import("./data/selectors");
    const bills = [mk("b1", "01", "100.00"), mk("b2", "02", "100.00"), mk("b3", "03", "400.00"), mk("b4", "04", "100.00")];
    const open = withBills(bills), confirmed = withBills(bills, { decisions: { "b3:price_history": "confirmed" } });
    expect(vendorStats(open, auditAll(open))[0].average?.toFixed(2)).toBe("200.00");
    expect(vendorStats(confirmed, auditAll(confirmed))[0].average?.toFixed(2)).toBe("100.00");
  });
  it("monthly spend counts a credited bill only for what was kept", async () => {
    const bills = [mk("c1", "04", "200.00"), mk("c2", "04", "50.00")];
    const credit = mk("c3", "04", "200.00", { isCredit: true, number: "CN-2", createdAt: 30 });
    const s = withBills([...bills, credit]);
    const april = dashboardMetrics(s, auditAll(s)).monthly.reduce((a, m) => a + m.total, 0);
    expect(april).toBe(50);
  });
});
