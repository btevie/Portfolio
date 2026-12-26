import { describe, expect, it } from "vitest";
import { detectColumnSwaps, rowCheck } from "./audit/row-verify";
import { checkPatientFigures, checkTypedEob, readPatientFigures } from "./audit/patient-math";
import { holdOf } from "./audit/verified";
import { unitDeltaFindings } from "./audit/unit-delta";
import { BASE_CONFIG_FOR_TEST, billOf, rowOf } from "./forensic-rows.fixtures";
import { lineProofs } from "./extraction/line-provenance";
import { stitchPages } from "./extraction/stitch-pages";
import { pdfLinesToText } from "./extraction/pdf-layout";
import { parseText } from "./extraction/parsers";
import { verifySpan } from "./grounding/span";
import { buildInvoice } from "./extraction/build";
import { cleanInvoiceExtras } from "./data/validate-state";
import { auditInvoice } from "./audit/engine";
import type { AppState } from "./types";

describe("row arithmetic", () => {
  it("is exact to the cent", () => {
    expect(rowCheck(rowOf("a", "3", "0.10", "0.30"), "EUR").ok).toBe(true);
    expect(rowCheck(rowOf("a", "3", "0.10", "0.31"), "EUR")).toMatchObject({ ok: false, gapMinor: BigInt(1) });
  });
});

describe("swapped columns", () => {
  it("proves a unit price and line total swap", () => {
    expect(detectColumnSwaps([rowOf("Hosting", "3", "30.00", "10.00")], "EUR")).toMatchObject([{ kind: "unit_total", rows: [0], certain: true }]);
  });
  it("proves a quantity and line total swap", () => {
    expect(detectColumnSwaps([rowOf("Seats", "50.00", "12.50", "4")], "EUR")).toMatchObject([{ kind: "qty_total", certain: true }]);
  });
  it("finds two rows holding each other's total, though the bill still adds up", () => {
    expect(detectColumnSwaps([rowOf("A", "2", "10.00", "15.00"), rowOf("B", "3", "5.00", "20.00")], "EUR")).toMatchObject([{ kind: "cross_row_total", rows: [0, 1] }]);
  });
  it("only notes a quantity and unit price that read backwards, never as proof", () => {
    const rows = [rowOf("A", "2", "9.99", "19.98"), rowOf("B", "1", "4.50", "4.50"), rowOf("C", "12.50", "2", "25.00")];
    expect(detectColumnSwaps(rows, "EUR")).toMatchObject([{ kind: "qty_unit", rows: [2], certain: false }]);
  });
  it("says nothing about an ordinary overcharge or clean rows", () => {
    expect(detectColumnSwaps([rowOf("A", "2", "10.00", "25.00"), rowOf("B", "1", "5.00", "5.00")], "EUR")).toEqual([]);
  });
  it("holds the bill at the review gate until the person confirms", () => {
    const inv = billOf([rowOf("A", "2", "10.00", "15.00"), rowOf("B", "3", "5.00", "20.00")], { total: "35.00", extraction: "csv" });
    expect(holdOf(inv)).toMatchObject({ reasons: ["column_swap"], confirmable: true });
    expect(holdOf({ ...inv, figuresConfirmed: holdOf(inv)!.residual!.stamp })).toBeNull();
  });
});

describe("per-line confidence and spans", () => {
  const page1 = "Vendor: Acme\nWidget large 2 10.00 20.00\nGadget 1 7.00 7.00";
  const page2 = "Sprocket 3 4.00 13.00";
  const lines = [rowOf("Widget large", "2", "10.00", "20.00"), rowOf("Gadget", "1", "7.00", "7.00"), rowOf("Sprocket", "3", "4.00", "13.00"), rowOf("Not printed", "1", "99.00", "99.00")];
  const proofs = lineProofs({ lines, currency: "EUR", pages: [page1, page2], method: "pdf" });
  it("grades each line on its own", () => {
    expect(proofs.map((p) => p.confidence)).toEqual(["high", "high", "low", "low"]);
    expect(proofs[2].fields.total.tier).toBe("conflict");
    expect(proofs[3].fields.total.tier).toBe("inferred");
  });
  it("points at text that is really there, on the right page", () => {
    expect(proofs[2].page).toBe(2);
    for (const p of proofs.slice(0, 3)) for (const f of ["quantity", "unitPrice", "total"] as const) {
      const span = p.fields[f].span!;
      expect([page1, page2][span.page! - 1].slice(span.start, span.end)).toBe(span.text);
    }
    expect(verifySpan(page1, proofs[0].fields.description.span, [page1, page2])).toBe(true);
    expect(proofs[3].fields.total.span).toBeUndefined();
  });
});

describe("medical arithmetic", () => {
  const text = "Total charges: $500.00\nInsurance adjustments: -$100.00\nInsurance paid $300.00\nAllowed amount $400.00\nPatient responsibility: $150.00";
  it("reads the labelled figures and names each sum that does not add up", () => {
    const figs = readPatientFigures(text)!;
    expect(figs).toEqual({ charges: "500.00", adjustments: "100.00", insurerPaid: "300.00", allowed: "400.00", responsibility: "150.00" });
    expect(checkPatientFigures(figs, "USD").map((x) => x.code)).toEqual(["balance", "allowed-split"]);
    expect(checkPatientFigures({ ...figs, responsibility: "100.00" }, "USD")).toEqual([]);
  });
  it("checks cost sharing only when all three parts are printed", () => {
    expect(checkPatientFigures({ copay: "20.00", responsibility: "100.00" }, "USD")).toEqual([]);
    expect(checkPatientFigures({ copay: "20.00", deductible: "50.00", coinsurance: "10.00", responsibility: "100.00" }, "USD")).toMatchObject([{ code: "cost-share" }]);
  });
  it("leaves a doubled label out rather than guess", () => {
    expect(readPatientFigures("Insurance paid 1.00\nInsurance paid 2.00\nAllowed amount 3.00")).toBeNull();
  });
  it("checks typed statement lines", () => {
    const eob = { deadlines: [], patientResponsibility: "30.00", eobLines: [{ id: "e1", label: "Visit", allowed: "20.00", patientOwes: "25.00" }, { id: "e2", label: "Lab", patientOwes: "10.00" }] };
    expect(checkTypedEob(eob, "USD").map((x) => x.code)).toEqual(["eob-line-e1", "eob-sum"]);
  });
});

describe("unit rate against the previous statement", () => {
  const prior = billOf([rowOf("Electricity 312 kWh (1 Oct 2026 - 31 Oct 2026)", "312", "0.25", "78.00")], { id: "p", date: "2026-11-01" });
  const ctx = { ...BASE_CONFIG_FOR_TEST, invoices: [prior] };
  const now = (unit: string, total: string) => billOf([rowOf("Electricity 200 kWh (1 Nov 2026 - 30 Nov 2026)", "200", unit, total)], { id: "n", date: "2026-12-01" });
  it("flags a rate rise hidden by lower usage, to the cent", () => {
    expect(unitDeltaFindings(now("0.29", "58.00"), ctx)).toMatchObject([{ amountAtRisk: "8.00", ruleId: "price_history" }]);
  });
  it("is silent at the same or a lower rate", () => {
    expect(unitDeltaFindings(now("0.25", "50.00"), ctx)).toEqual([]);
    expect(unitDeltaFindings(now("0.20", "40.00"), ctx)).toEqual([]);
  });
});

describe("tables split across pages", () => {
  const p1 = ["Acme Supplies", "Invoice # A-1", "Description Qty Price Amount", "Widget 2 10.00 20.00", "Heavy duty sprocket assembly", "Continued on next page", "Page 1 of 2"];
  const p2 = ["Acme Supplies", "Invoice # A-1", "Description Qty Price Amount", "3 4.00 12.00", "Gadget 1 7.00 7.00", "Total 39.00", "Page 2 of 2"];
  it("drops repeated furniture and joins the row cut by the page break", () => {
    const s = stitchPages([p1, p2]);
    expect(s.joined).toBe(1);
    expect(s.lines).toContain("Heavy duty sprocket assembly  3 4.00 12.00");
    expect(s.lines.filter((l) => l === "Acme Supplies")).toHaveLength(1);
  });
  it("reconciles once stitched", () => {
    const read = parseText(pdfLinesToText(stitchPages([p1, p2]).lines), "EUR", "pdf");
    expect(read.lines.map((l) => l.total)).toEqual(["20.00", "12.00", "7.00"]);
    expect(read.total).toBe("39.00");
  });
  it("keeps the same charge printed on both pages, and leaves one page alone", () => {
    expect(stitchPages([["Rent 1 5.00 5.00"], ["Rent 1 5.00 5.00"]]).lines).toHaveLength(2);
    expect(stitchPages([p1]).lines).toEqual(p1);
  });
});

describe("through the reader, the stored bill and the audit", () => {
  const text = "Vendor: City Clinic\nInvoice #: C-1\nInvoice date: 2026-12-01\nDue date: 2026-12-20\nCurrency: USD\nOffice visit | 1 | 150.00 | 150.00\nInsurance paid $30.00\nAllowed amount $100.00\nPatient responsibility: $90.00\nTotal: 150.00";
  const state = { vendors: [], invoices: [] } as unknown as AppState;
  const { invoice } = buildInvoice({ ...parseText(text, "USD"), rawText: text, medical: true }, state, 1);
  it("keeps the line record and the printed insurer figures, and they survive the stored-state check", () => {
    expect(invoice.lineProofs?.[0]).toMatchObject({ line: 0, confidence: "high" });
    expect(invoice.patientFigures).toMatchObject({ insurerPaid: "30.00", allowed: "100.00", responsibility: "90.00" });
    expect(cleanInvoiceExtras(invoice)).toEqual(invoice);
    expect(cleanInvoiceExtras({ ...invoice, lineProofs: [{ line: -1 }] as never, patientFigures: { allowed: "x" } })).not.toHaveProperty("lineProofs");
  });
  it("asks about the insurer sum without claiming money", () => {
    const found = auditInvoice(invoice, { ...BASE_CONFIG_FOR_TEST, invoices: [invoice] }).findings.find((f) => f.id.includes("patient-math-allowed-split"));
    expect(found).toMatchObject({ classification: "REVIEW_NEEDED", amountAtRisk: "0.00" });
  });
});
