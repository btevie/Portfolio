import { describe, expect, it } from "vitest";
import { assessCapture, retakeMessage, scanDpi, textlessPages } from "./capture-quality";
import { anchorDoubts, holdOnAnchors } from "./critical-anchors";
import { layoutAdvisories, layoutPrint, layoutSimilarity, metadataAdvisories } from "./reissue-signals";
import { autoConfirmTotal } from "./auto-confirm";
import { applyVendorMemory } from "./vendor-memory";
import type { AppState } from "../types";
import { costScore, COST } from "../fixtures/accuracy";
import type { ExtractedInvoice } from "./types";
import type { Invoice } from "../types";
import type { Fixture } from "../fixtures/schema";
import type { Run } from "../fixtures/pipeline";

describe("capture quality", () => {
  const good = { sharpness: 300, contrast: 180, skew: 0, longSide: 2400 };
  it("separates retake from review hold", () => {
    expect(assessCapture(good)).toEqual([]);
    expect(retakeMessage(assessCapture({ ...good, longSide: 300 }))).toMatch(/^Retake needed/);
    const held = assessCapture({ ...good, longSide: 900, skew: -7, contrast: 50 });
    expect(held.map((r) => [r.code, r.decision])).toEqual([["dpi", "hold"], ["contrast", "hold"], ["skew", "hold"]]);
    expect(retakeMessage(held)).toBeNull();
  });
  it("names unread pages only when other pages had text", () => {
    expect(textlessPages(["Invoice INV-1 total", ""])).toEqual([2]);
    expect(textlessPages(["", ""])).toEqual([]);
  });
});

const bill: ExtractedInvoice = { vendorName: "Acme", number: "INV-7", date: "2026-11-01", dueDate: "2026-12-01", currency: "EUR", lines: [{ description: "Hosting", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "21.00", total: "121.00", lowConfidence: [], method: "text" };
const text = "Acme\nInvoice INV-7\nHosting 100.00\nSubtotal 100.00\nVAT 21.00\nTotal EUR 121.00";

describe("critical anchors", () => {
  const anchors = (e: Partial<ExtractedInvoice>, t = text) => anchorDoubts({ ...bill, ...e }, t).map((d) => d.anchor);
  it("asks nothing when every anchor is on the bill and adds up", () => expect(anchors({})).toEqual([]));
  it("doubts a total, number or currency the text does not bear out", () => {
    expect(anchors({ total: "122.00" })).toEqual(["total", "subtotal"]);
    expect(anchors({ number: "INV-1" })).toEqual(["number"]);
    expect(anchors({ currency: "GBP" })).toEqual(["currency"]);
  });
  it("flags subtotal against total to the cent", () => expect(anchors({ total: "121.01" }, text.replace("121.00", "121.01"))).toEqual(["subtotal"]));
  it("flags a tax figure that is not the printed one", () => expect(anchors({ taxAmount: "20.00", total: "120.00" }, text.replace("121.00", "120.00"))).toContain("tax"));
  it("flags money off that was read as a charge", () => {
    const t = "Acme\nInvoice INV-7\nHosting 100.00\nLoyalty credit -10.00\nTotal EUR 110.00";
    expect(anchors({ lines: [bill.lines[0], { ...bill.lines[0], description: "Loyalty credit", unitPrice: "10.00", total: "10.00" }], subtotal: "110.00", taxAmount: "0.00", total: "110.00" }, t)).toContain("sign");
  });
  it("adds the field to the doubts, which also stops auto-confirm", () => {
    const held = holdOnAnchors({ ...bill, total: "121.01", lowConfidence: [] }, text.replace("121.00", "121.01"));
    expect(held.lowConfidence).toEqual(["total"]);
    expect(autoConfirmTotal(held, text)).toBe(held);
  });
});

describe("limits found on review", () => {
  it("never lets vendor memory clear a currency the checks held", () => {
    const state = { vendors: [], invoices: [{ vendorName: "Acme", currency: "USD", date: "2026-01-01", dueDate: "2026-02-01", createdAt: 1 }] } as unknown as AppState;
    const doubted = { ...bill, currency: "GBP" as const, lowConfidence: ["currency" as const] };
    expect(applyVendorMemory(doubted, state).currency).toBe("USD");
    const held = applyVendorMemory({ ...doubted, held: ["currency" as const] }, state);
    expect([held.currency, held.lowConfidence]).toEqual(["GBP", ["currency"]]);
  });
  it("does not read a total as a tax row, and leaves a bill with no text alone", () => {
    expect(anchorDoubts({ ...bill, taxAmount: "0.00", subtotal: "121.00", lines: [{ ...bill.lines[0], total: "121.00" }] }, "Acme INV-7\nTax invoice total EUR 121.00")).toEqual([]);
    expect(holdOnAnchors(bill, "")).toBe(bill);
  });
  it("measures a scan from its pixels and page size", () => {
    expect(scanDpi([{ w: 612, h: 792 }], 612, 792)).toBe(72);
    expect(scanDpi([{ w: 2550, h: 3300 }], 612, 792)).toBe(300);
    expect(scanDpi([], 612, 792)).toBeUndefined();
  });
});

describe("reissue hints", () => {
  it("speaks up about late edits and editing tools, and otherwise stays quiet", () => {
    expect(metadataAdvisories({ created: "D:20261101000000", modified: "D:20261101235900" })).toEqual([]);
    expect(metadataAdvisories({ created: "D:20261101000000", modified: "D:20261120000000", producer: "iLovePDF" })).toHaveLength(2);
  });
  const page = ["Acme Hosting", "Invoice", "Bill to", "Payment terms", "Questions? Write to us", "Registered office", "Server 100.00"];
  it("ignores amounts and notices a changed template", () => {
    const a = layoutPrint([page]);
    expect(layoutSimilarity(a, layoutPrint([page.map((l) => l.replace("100.00", "140.00"))]))).toBe(1);
    const other = layoutPrint([["ACME", "Statement", "Send money to", "New account", "Thank you", "Helpdesk"]]);
    const prior = [{ vendorName: "Acme", number: "INV-7", layoutPrint: a, createdAt: 1 } as Invoice];
    expect(layoutAdvisories({ vendorName: "Acme", number: "INV-7", layoutPrint: other }, prior)[0]).toMatch(/reissue/);
    expect(layoutAdvisories({ vendorName: "Acme", number: "INV-7", layoutPrint: a }, prior)).toEqual([]);
  });
});

describe("cost-weighted score", () => {
  const f = { id: "a", input: { kind: "text", text: "x" }, expectedTotalDueCents: 100, expectedTaxCents: null, expectedCurrency: "EUR", expectedVendor: null, expectedDate: null, expectedSignedLineCents: null } as unknown as Fixture;
  const run = (over: Partial<Run>) => ({ id: "a", total: 100, currency: "EUR", reconciles: "ok", lines: [], doubts: [], ...over }) as unknown as Run;
  it("charges an unnoticed error ten times a held one", () => {
    expect(costScore([f], [run({ total: 90 })]).points).toBe(COST.total);
    expect(costScore([f], [run({ total: 90, doubts: ["total"] })]).points).toBe(COST.total / 10);
    expect(costScore([f], [run({})]).points).toBe(0);
    expect(costScore([f], [run({ doubts: ["total"] })]).needlessHolds).toBe(1);
  });
});
