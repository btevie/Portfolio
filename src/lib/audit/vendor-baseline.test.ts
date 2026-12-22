import { describe, expect, it } from "vitest";
import type { ContractRate, Invoice, Vendor } from "../types";
import { cleanInvoiceExtras } from "../data/validate-state";
import { auditInvoice } from "./engine";
import { inputDetail } from "./input-detail";
import { compareLines } from "./line-compare";
import { DEFAULT_CONFIG, type AuditContext } from "./types";

type L = [description: string, quantity: string, unitPrice: string, total?: string];
let n = 0;
const bill = (date: string, lines: L[], over: Partial<Invoice> = {}): Invoice => {
  const id = `b${++n}`;
  const lineItems = lines.map(([description, quantity, unitPrice, total], i) => ({ id: `${id}-l${i}`, description, quantity, unitPrice, total: total ?? (Number(quantity) * Number(unitPrice)).toFixed(2), kind: "item" as const }));
  const total = lineItems.reduce((a, l) => a + Math.round(Number(l.total) * 100), 0);
  const money = (total / 100).toFixed(2);
  return { id, vendorId: "v", vendorName: "Acme", number: id, date, dueDate: date, currency: "EUR", lineItems, subtotal: money, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: money, paymentStatus: "unpaid", source: "upload", createdAt: n, ...over };
};
const ctx = (invoices: Invoice[], over: Partial<AuditContext> = {}): AuditContext => ({ today: "2026-12-20", invoices, contractRates: [], config: DEFAULT_CONFIG, ...over });
const diff = (a: Invoice, b: Invoice, over: Partial<AuditContext> = {}) => compareLines(b, ctx([a, b], over))!;

describe("repeat-vendor line diff", () => {
  it("lists added, removed and price-changed lines in exact cents", () => {
    const a = bill("2026-10-01", [["Hosting", "3", "0.10"], ["Support", "1", "5.00"]]);
    const b = bill("2026-11-01", [["Hosting", "3", "0.20"], ["Backup", "1", "0.07"]]);
    const r = diff(a, b);
    expect(r.rows.map((x) => [x.description, x.status, x.deltaMinor])).toEqual([["Hosting", "changed", "30"], ["Backup", "new", "7"], ["Support", "gone", "-500"]]);
    expect(r.rows[0]).toMatchObject({ delta: "0.30", unitDiff: "0.10", step: { kind: "unannounced" } });
    expect(compareLines(b, ctx([a, b]))).toEqual(r);
  });
  it("pairs repeated descriptions one to one, identical figures first", () => {
    const a = bill("2026-10-01", [["Seat", "1", "10.00"], ["Seat", "1", "12.00"]]);
    const b = bill("2026-11-01", [["Seat", "1", "12.00"], ["Seat", "1", "11.00"], ["Seat", "1", "9.00"]]);
    expect(diff(a, b).rows.map((x) => [x.status, x.deltaMinor])).toEqual([["same", "0"], ["changed", "100"], ["new", "900"]]);
  });
});

describe("promo expiry", () => {
  const before = () => bill("2026-10-01", [["Fibre", "1", "20.00"]], { promo: { ends: "2026-10-15", match: "fibre", standardPrice: "35.00" } });
  const stepOf = (a: Invoice, b: Invoice, over?: Partial<AuditContext>) => diff(a, b, over).rows[0].step;

  it("marks the first rise after a recorded promo as expected", () => {
    expect(stepOf(before(), bill("2026-11-01", [["Fibre", "1", "35.00"]]))).toEqual({ kind: "expected", ends: "2026-10-15", standardPrice: "35.00" });
  });
  it("separates the part above the announced price", () => {
    expect(stepOf(before(), bill("2026-11-01", [["Fibre", "1", "35.01"]]))).toMatchObject({ kind: "above_announced" });
  });
  it("calls a rise unannounced during the promo, on another line, or once the promo was already past", () => {
    expect(stepOf(before(), bill("2026-10-10", [["Fibre", "1", "35.00"]]))).toEqual({ kind: "unannounced" });
    const other = bill("2026-10-01", [["TV", "1", "8.00"]], { promo: { ends: "2026-10-15", match: "fibre" } });
    expect(stepOf(other, bill("2026-11-01", [["TV", "1", "9.00"]]))).toEqual({ kind: "unannounced" });
    const old = before(), mid = bill("2026-11-01", [["Fibre", "1", "35.00"]]), later = bill("2026-12-01", [["Fibre", "1", "40.00"]]);
    expect(compareLines(later, ctx([old, mid, later]))!.rows[0].step).toEqual({ kind: "unannounced" });
  });
  it("reads promo ends recorded on the vendor tariff or as a contract rate", () => {
    const a = bill("2026-10-01", [["Fibre", "1", "20.00"]]), b = bill("2026-11-01", [["Fibre", "1", "35.00"]]);
    const vendor: Vendor = { id: "v", name: "Acme", category: "Telecom", billing: "fixed", monitoring: { enabled: true, notify: true }, contract: { tariffs: [{ match: "fibre", currency: "EUR", tiers: [{ price: "35.00" }], promoPrice: "20.00", promoEnds: "2026-10-31" }] } };
    expect(stepOf(a, b, { vendor })).toMatchObject({ kind: "expected", standardPrice: "35.00" });
    const rate: ContractRate = { id: "r", vendorId: "v", match: "fibre", unitPrice: "20.00", unit: "month", currency: "EUR", promo: true, validTo: "2026-10-31" };
    expect(stepOf(a, b, { contractRates: [rate] })).toMatchObject({ kind: "expected" });
  });
  it("covers a discount line and a bill discount that fall away", () => {
    const a = bill("2026-10-01", [["Fibre", "1", "35.00"], ["Welcome discount", "1", "-15.00"]], { discounts: "1.00", promo: { ends: "2026-10-15" } });
    const r = diff(a, bill("2026-11-01", [["Fibre", "1", "35.00"]]));
    expect(r.rows[1]).toMatchObject({ status: "gone", deltaMinor: "1500", step: { kind: "expected" } });
    expect(r.discountDrop).toMatchObject({ from: "1.00", to: "0.00", step: { kind: "expected" } });
  });
  it("keeps a valid saved promo and drops a malformed one", () => {
    expect(cleanInvoiceExtras(before()).promo?.ends).toBe("2026-10-15");
    expect(cleanInvoiceExtras({ ...before(), promo: { ends: "soon" } }).promo).toBeUndefined();
    expect(cleanInvoiceExtras({ ...before(), promo: { ends: "2026-10-15", standardPrice: "-1" } }).promo).toBeUndefined();
  });
});

describe("SUMMARY_ONLY", () => {
  it.each(["Invoice total (no line items found)", "Total", "Amount due", "Card payment", "POS purchase", "Totaal", "Pinbetaling", "ACME"])("tags a single %s line", (d) => {
    expect(inputDetail(bill("2026-11-01", [[d, "1", "42.00"]]))).toBe("SUMMARY_ONLY");
  });
  it("tags no lines at all, and a card or bank record of one charge", () => {
    expect(inputDetail(bill("2026-11-01", [], { total: "42.00" }))).toBe("SUMMARY_ONLY");
    expect(inputDetail(bill("2026-11-01", [["SQ *ACME 4411", "1", "42.00"]], { recordKind: "card" }))).toBe("SUMMARY_ONLY");
  });
  it("leaves real lines alone", () => {
    expect(inputDetail(bill("2026-11-01", [["Hosting", "1", "42.00"]]))).toBe("ITEMIZED");
    expect(inputDetail(bill("2026-11-01", [["Total", "2", "21.00"]]))).toBe("ITEMIZED");
    expect(inputDetail(bill("2026-11-01", [["Total", "1", "40.00"], ["Fee", "1", "2.00"]]))).toBe("ITEMIZED");
  });
  it("skips line checks and the diff, but keeps bill-level checks", () => {
    const a = bill("2026-10-01", [["Hosting", "1", "40.00"]]);
    const b = bill("2026-11-01", [["Card payment", "1", "40.00"]], { total: "40.00" });
    const r = auditInvoice(b, ctx([a, b]));
    expect(r.inputDetail).toBe("SUMMARY_ONLY");
    expect(r.rulesRun).not.toContain("duplicate_line");
    expect(r.rulesRun).not.toContain("unexpected_fee");
    expect(r.rulesRun).toContain("price_history");
    expect(r.findings.filter((f) => f.id.includes(b.lineItems[0].id))).toEqual([]);
    expect(compareLines(b, ctx([a, b]))).toMatchObject({ skipped: "SUMMARY_ONLY", rows: [] });
  });
  it("compares an itemised bill with the last itemised one, skipping a receipt in between", () => {
    const a = bill("2026-09-01", [["Hosting", "1", "40.00"]]);
    const receipt = bill("2026-10-01", [["Total", "1", "40.00"]]);
    const c = bill("2026-11-01", [["Hosting", "1", "41.00"]]);
    expect(compareLines(c, ctx([a, receipt, c]))!.previous.id).toBe(a.id);
  });
});
