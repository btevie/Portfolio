import { describe, expect, it } from "vitest";
import { analyzePages, groupLabel, headingNumber, missingPageNote, pageMarker } from "./pdf-pages";

const page = (num: string | null, n?: number, of?: number, body = "Hosting 1 x 100.00") =>
  [num ? `Invoice number: ${num}` : "", "Acme BV", body, n ? `Page ${n} of ${of}` : ""].filter(Boolean).join("\n");

describe("page markers and invoice numbers", () => {
  it("reads 'Page X of Y' in several languages and rejects nonsense", () => {
    expect(pageMarker("footer Page 2 of 5")).toEqual({ page: 2, of: 5 });
    expect(pageMarker("Seite 1 von 3")).toEqual({ page: 1, of: 3 });
    expect(pageMarker("Pagina 2/4")).toEqual({ page: 2, of: 4 });
    expect(pageMarker("Page 7 of 3")).toBeNull();
    expect(pageMarker("Total 12 of 40 items")).toBeNull();
  });
  it("finds the invoice number only in the heading of a page", () => {
    expect(headingNumber("Invoice No: INV-2026-14\nBill to")).toBe("INV-2026-14");
    expect(headingNumber("Rechnungsnummer: RE-9001")).toBe("RE-9001");
    expect(headingNumber("Factuurnummer 2026/118")).toBe("2026/118");
    expect(headingNumber(`${"line\n".repeat(30)}Invoice number: LATE-1`)).toBeNull();
    expect(headingNumber("Invoice date: 2026-11-01")).toBeNull();
  });
});

describe("splitting one PDF into invoices", () => {
  it("keeps a single multi-page invoice together", () => {
    const g = analyzePages([page("A-1", 1, 3), page(null, 2, 3, "more lines"), page("A-1", 3, 3, "Total 300.00")]);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ pages: [1, 2, 3], number: "A-1", missing: [], declaredPages: 3 });
  });
  it("splits where a different invoice number heads a page", () => {
    const g = analyzePages([page("A-1"), page("A-2"), page("A-3")]);
    expect(g.map((x) => x.number)).toEqual(["A-1", "A-2", "A-3"]);
    expect(g.map((x) => x.pages)).toEqual([[1], [2], [3]]);
  });
  it("splits where 'Page 1 of N' starts over, and keeps unnumbered continuation pages", () => {
    const g = analyzePages([page("A-1", 1, 2), page(null, 2, 2), page("B-7", 1, 2), page(null, 2, 2)]);
    expect(g.map((x) => x.pages)).toEqual([[1, 2], [3, 4]]);
    expect(g.map((x) => x.number)).toEqual(["A-1", "B-7"]);
  });
  it("never cuts a bill that only repeats its own number", () => {
    const g = analyzePages([page("INV 0042"), page("inv-0042")]);
    expect(g).toHaveLength(1);
  });
  it("leaves a PDF with no numbers or markers as one invoice", () => {
    expect(analyzePages(["Hosting 100.00\nTotal 100.00", "Support 20.00"])).toHaveLength(1);
    expect(analyzePages([])).toEqual([]);
  });
});

describe("missing-page guard", () => {
  it("flags a gap, a missing first page and a missing last page", () => {
    expect(analyzePages([page("A-1", 1, 3), page("A-1", 3, 3)])[0].missing).toEqual([2]);
    expect(analyzePages([page("A-1", 2, 3), page("A-1", 3, 3)])[0].missing).toEqual([1]);
    expect(analyzePages([page("A-1", 1, 3), page("A-1", 2, 3)])[0].missing).toEqual([3]);
  });
  it("is quiet when every page is there or nothing is numbered", () => {
    expect(analyzePages([page("A-1", 1, 2), page("A-1", 2, 2)])[0].missing).toEqual([]);
    expect(analyzePages([page("A-1")])[0].missing).toEqual([]);
  });
  it("checks each invoice of a multi-invoice file on its own", () => {
    const g = analyzePages([page("A-1", 1, 2), page("A-1", 2, 2), page("B-2", 1, 3), page("B-2", 3, 3)]);
    expect(g.map((x) => x.missing)).toEqual([[], [2]]);
    const note = missingPageNote(g[1], 1, 2)!;
    expect(note).toContain("Invoice 2 of 2 in this file (B-2)");
    expect(note).toContain("page 2 is missing");
    expect(missingPageNote(g[0], 0, 2)).toBeNull();
  });
  it("uses the most common page count when markers disagree", () => {
    const g = analyzePages([page("A-1", 1, 3), page("A-1", 2, 3), page("A-1", 3, 4)]);
    expect(g[0].declaredPages).toBe(3);
    expect(g[0].missing).toEqual([]);
  });
  it("labels groups for the person", () => {
    const g = analyzePages([page("A-1"), page("A-1", 2, 2), page("B-1", 1, 2)]);
    expect(g.map(groupLabel)).toEqual(["Invoice A-1 (pages 1–2)", "Invoice B-1 (page 3)"]);
  });
});

describe("coderabbit review fixes", () => {
  it("splits pages headed by single-digit invoice numbers", () => {
    expect(analyzePages([page("7"), page("8")])).toHaveLength(2);
  });
  it("does not call a page missing when an unmarked page could be it", () => {
    const g = analyzePages([page("A-1", 1, 2), page(null)]);
    expect(g).toHaveLength(1);
    expect(g[0].missing).toEqual([]);
  });
});
