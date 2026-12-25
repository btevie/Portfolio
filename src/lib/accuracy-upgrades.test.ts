import { describe, expect, it } from "vitest";
import { disputeRange } from "./audit/dispute-range";
import { auditInvoice } from "./audit/engine";
import { reviewProposals, scoreReadings } from "./audit/proposals";
import { pageHinkley, rateDriftFindings } from "./audit/rate-drift";
import { DEFAULT_CONFIG, type AuditContext } from "./audit/types";
import { signFlipSets } from "./engine/sign-flip";
import { conflictReport } from "./extraction/two-pass";
import { bestLink, linkScore } from "./linkage/fellegi-sunter";
import { codingChecks } from "./medical-audit/coding";
import { reconcileStatement } from "./recon/reconcile";
import type { Invoice, InvoiceLineItem } from "./types";

const B = BigInt;
const line = (id: string, description: string, total: string, quantity = "1", unitPrice = total): InvoiceLineItem => ({ id, description, quantity, unitPrice, total, kind: "item" });
const bill = (over: Partial<Invoice> = {}): Invoice => ({ id: "i1", vendorId: "v1", vendorName: "Acme", number: "INV-1001", date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR", lineItems: [line("a", "Hosting", "100.00")], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", extraction: "text", createdAt: 1, ...over });
const ctx = (invoices: Invoice[]): AuditContext => ({ today: "2026-12-25", invoices, contractRates: [], config: DEFAULT_CONFIG });
/** 100 + 20 + 30 printed, total 50: both credits lost their minus. */
const lostSigns = () => bill({ lineItems: [line("a", "Hosting", "100.00"), line("b", "Credit March", "20.00"), line("c", "Goodwill adjustment", "30.00")], total: "50.00" });

describe("sign-flip solver", () => {
  it("returns every smallest set that closes the gap, and nothing for an odd gap", () => {
    expect(signFlipSets([B(10000), B(2000), B(3000)], B(-10000))).toEqual({ sets: [[1, 2]], truncated: false });
    expect(signFlipSets([B(500), B(500), B(200), B(300)], B(-1000)).sets).toEqual([[0], [1]]);
    expect(signFlipSets([B(500)], B(-999)).sets).toEqual([]);
  });
  it("gives up rather than searching part of a size", () => {
    expect(signFlipSets(Array.from({ length: 400 }, () => B(1)), B(-6))).toEqual({ sets: [], truncated: true });
  });
  it("searches four-line sets on a long bill, and stays quick when every figure is the same", () => {
    const long = [...Array.from({ length: 200 }, (_, i) => B(100_000 + i * 1000)), B(1), B(2), B(4), B(8)];
    expect(signFlipSets(long, B(-30)).sets).toEqual([[200, 201, 202, 203]]);
    const same = signFlipSets(Array.from({ length: 300 }, () => B(5)), B(-40));
    expect(same.sets).toHaveLength(5);
    expect(same.truncated).toBe(true);
  });
  it("proposes the two signs, holds the bill and changes nothing", () => {
    const inv = lostSigns(), before = JSON.stringify(inv);
    expect(reviewProposals(inv)[0]).toMatch(/Credit March.*and.*Goodwill/);
    expect(auditInvoice(inv, ctx([inv])).findings.every((f) => f.amountAtRisk === "0.00")).toBe(true);
    expect(JSON.stringify(inv)).toBe(before);
  });
  it("offers a set on the review screen when no single sign explains the gap", () => {
    const report = conflictReport([], { lines: lostSigns().lineItems, discounts: "0.00", currency: "EUR", residual: "-100.00" });
    expect(report?.rows.filter((r) => r.kind === "sign_hint")).toHaveLength(1);
    expect(report?.rows[0].message).toMatch(/^Needs Review/);
  });
});

describe("tax mode and column role", () => {
  it("picks tax-included prices and a swapped amount column", () => {
    expect(scoreReadings({ rows: [["1", "121.00", "121.00"]], total: "121.00", taxAmount: "21.00", taxRate: "21", currency: "EUR" })[0]).toMatchObject({ tax: "included", reconciles: true });
    expect(scoreReadings({ rows: [["2", "20.00", "10.00"], ["3", "15.00", "5.00"]], total: "35.00", taxAmount: "0.00", currency: "EUR" })[0]).toMatchObject({ amountColumn: "unitPrice", reconciles: true });
  });
});

describe("column proposals", () => {
  it("speaks only when the bill fails as read", () => {
    const fine = bill({ extraction: "ocr", ocrConfidence: 40 });
    expect(reviewProposals(fine)).toEqual([]);
    const swapped = bill({ lineItems: [line("a", "Paper", "10.00", "2", "20.00"), line("b", "Ink", "5.00", "3", "15.00")], total: "35.00" });
    expect(reviewProposals(swapped).join(" ")).toContain("unit price column");
  });
});

describe("linkage regions", () => {
  const rec = { amountMinor: B(12000), date: "2026-11-01", ref: "INV-1001", text: "Hosting October" };
  it("match, review and non-match", () => {
    expect(linkScore(rec, rec).region).toBe("match");
    expect(linkScore(rec, { ...rec, ref: "A-77" }).region).toBe("review");
    expect(linkScore(rec, { amountMinor: B(999), date: "2026-01-01", ref: "Z-1", text: "Chairs" }).region).toBe("non_match");
  });
  it("never calls a tie a match", () => {
    expect(bestLink(rec, [rec, rec], (x) => x)?.region).toBe("review");
  });
  it("never takes a monthly charge for last month's bill", () => {
    const st = { id: "s", vendorId: "v1", label: "Dec", currency: "EUR", lines: [{ id: "l1", date: "2026-12-01", ref: "INV-1002", description: "Hosting", amount: "100.00", kind: "charge" as const }] };
    expect(reconcileStatement(st, [bill()])[0].title).toContain("with no bill");
  });
  it("names a likely bill for a statement charge and keeps the money flagged", () => {
    const st = { id: "s", vendorId: "v1", label: "Nov", currency: "EUR", lines: [{ id: "l1", date: "2026-11-02", ref: "INV-1007", description: "Hosting", amount: "100.00", kind: "charge" as const }] };
    const [f] = reconcileStatement(st, [bill()]);
    expect(f).toMatchObject({ kind: "orphan_charge", amount: "100.00" });
    expect(f.title).toContain("may be bill INV-1001");
  });
  it("links an EOB line filed under another code", () => {
    const found = codingChecks({ currency: "USD", lines: [{ id: "a", description: "Chest x-ray", code: "71046", units: 1, amountMinor: 9000, serviceDate: "2026-11-01" }] },
      { lines: [{ id: "e", label: "Chest x-ray", code: "71045", serviceDate: "2026-11-01", billedMinor: 9000, insurerPaidMinor: 0, patientRespMinor: 0 }] });
    expect(found.find((f) => f.id === "eob-missing-71046")?.proof.join(" ")).toContain("71045");
  });
});

describe("rate drift", () => {
  const rates = (...v: number[]) => pageHinkley(v.map(B));
  it("fires on a step that stays and on a slow ramp", () => {
    expect(rates(100000, 100000, 100000, 108000, 108000)).not.toBeNull();
    expect(rates(100000, 100000, 100000, 102000, 104000, 106000, 108000)).not.toBeNull();
  });
  it("stays quiet on noise, one spike and a rate that came back", () => {
    expect(rates(100000, 100500, 99500, 100500, 99500, 100500)).toBeNull();
    expect(rates(100000, 100000, 100000, 100000, 130000)).toBeNull();
    expect(rates(100000, 100000, 100000, 130000, 130000, 100000)).toBeNull();
  });
  it("reads cents per month, so February is not a rise", () => {
    const month = (i: number, end: string, total: string) => bill({ id: `m${i}`, number: `M-${i}`, date: `2026-0${i}-01`, createdAt: i, total, subtotal: total, lineItems: [line("a", `Hosting 2026-0${i}-01 to 2026-0${i}-${end}`, total)] });
    const flat = [month(1, "31", "100.00"), month(2, "28", "100.00"), month(3, "31", "100.00"), month(4, "30", "100.00"), month(5, "31", "100.00")];
    expect(rateDriftFindings(flat[4], ctx(flat))).toEqual([]);
    const up = [...flat.slice(0, 3), month(4, "30", "109.00"), month(5, "31", "109.00")];
    const [f] = rateDriftFindings(up[4], ctx(up));
    expect(f).toMatchObject({ amountAtRisk: "0.00", classification: "REVIEW_NEEDED" });
  });
});

describe("OCR intervals", () => {
  it("claims nothing when the bill asks less than its lines, whichever way it is read", () => {
    const inv = lostSigns();
    expect(disputeRange(inv, ctx([inv]))).toMatchObject({ kind: "range", minMinor: B(0), maxMinor: B(0) });
    expect(disputeRange({ ...inv, figuresConfirmed: "5000:15000" }, ctx([inv]))).toBeNull();
  });
  it("runs from nothing to the gap when the bill asks more than its lines", () => {
    const inv = bill({ total: "150.00" });
    expect(disputeRange(inv, ctx([inv]))).toMatchObject({ kind: "range", minMinor: B(0), maxMinor: B(5000) });
  });
  it("is withheld for a hard-to-read photo", () => {
    const inv = bill({ extraction: "ocr", ocrConfidence: 40 });
    expect(disputeRange(inv, ctx([inv]))?.kind).toBe("withheld");
  });
});
