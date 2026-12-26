import { describe, expect, it } from "vitest";
import type { EInvoice } from "../audit/domains/einvoice";
import { crossCheckLines, crossCheckPaymentQr, parsePaymentQr } from "./dual-source";
import { ambiguousAmounts, layerNotes, scanTextLayer, type LayerItem } from "./text-layer-guard";

const xml = (o: Partial<EInvoice> = {}): EInvoice => ({
  syntax: "UBL", profile: "Peppol BIS", isCredit: false, number: "INV-1", currency: "EUR", docAdjust: "0",
  lines: [
    { id: "1", name: "Consulting services March", quantity: "10", unitPrice: "95.00", lineTotal: "950.00", adjust: "0" },
    { id: "2", name: "Hosting premium plan", quantity: "1", unitPrice: "49.99", lineTotal: "49.99", adjust: "0" },
  ],
  vat: [{ rate: "21", taxable: "999.99", tax: "210.00" }], totals: { lineTotal: "999.99", taxExclusive: "999.99", tax: "210.00", taxInclusive: "1209.99", payable: "1209.99" }, ...o,
});
const page = ["Consulting services March 10 95,00 950,00", "Hosting premium plan 1 49,99 49,99", "BTW 21% 210,00", "Totaal 1.209,99"].join("\n");

describe("XML lines against the page, to the cent", () => {
  it("matches when every line and the VAT agree", () => {
    const c = crossCheckLines(xml(), page);
    expect(c.status).toBe("match"); expect(c.matched).toBe(3); expect(c.items).toEqual([]);
  });
  it("catches a one-cent change on a line and on the VAT, and says by how much", () => {
    const c = crossCheckLines(xml(), page.replace("949,99", "").replace("49,99 49,99", "49,99 50,00").replace("210,00", "210,01"));
    expect(c.status).toBe("mismatch");
    expect(c.items.map((i) => [i.field, i.diffMinor])).toEqual([["line", "1"], ["tax", "1"]]);
  });
  it("does not judge a line the page does not show", () => {
    const c = crossCheckLines(xml(), "Something else entirely 12,00");
    expect(c.status).toBe("unverified"); expect(c.items.every((i) => i.status === "unverified")).toBe(true);
  });
});

describe("payment QR against the invoice", () => {
  const epc = ["BCD", "002", "1", "SCT", "ABNANL2A", "Acme BV", "NL91 ABNA 0417 1643 00", "EUR1209.99", "", "INV-1", ""].join("\n");
  const swiss = (amount: string, cur = "CHF") => ["SPC", "0200", "1", "CH4431999123000889012", "S", "Muster AG", "Gasse", "1", "8000", "Zürich", "CH", "", "", "", "", "", "", "", amount, cur, "", "", "", "", "", "", "", "NON", "", "", ""].join("\n");
  it("reads EPC and Swiss QR text, and nothing else", () => {
    expect(parsePaymentQr(epc)).toMatchObject({ kind: "epc", iban: "NL91ABNA0417164300", currency: "EUR", amount: "1209.99" });
    expect(parsePaymentQr(swiss("100.50"))).toMatchObject({ kind: "swiss", currency: "CHF", amount: "100.50" });
    expect(parsePaymentQr("https://example.com/pay?amount=5")).toBeNull();
    expect(parsePaymentQr(epc.replace("NL91 ABNA 0417 1643 00", "not an iban"))).toBeNull();
    expect(parsePaymentQr(epc.replace("EUR1209.99", "EUR1e3"))).toBeNull();
  });
  it("matches an agreeing QR and flags a one-cent amount, a currency, or an account change", () => {
    const qr = parsePaymentQr(epc)!, bill = { total: "1209.99", currency: "EUR", iban: "NL91ABNA0417164300" };
    expect(crossCheckPaymentQr(qr, bill)).toMatchObject({ status: "match", matched: 3 });
    const cent = crossCheckPaymentQr({ ...qr, amount: "1210.00" }, bill);
    expect(cent.items[0]).toMatchObject({ field: "qr-amount", status: "mismatch", diffMinor: "1" });
    expect(crossCheckPaymentQr({ ...qr, currency: "USD" }, bill).items[0].field).toBe("qr-currency");
    expect(crossCheckPaymentQr(qr, { ...bill, iban: "DE89370400440532013000" }).items[0].field).toBe("qr-account");
  });
  it("an open amount is unverified, not a mismatch", () => {
    const qr = parsePaymentQr(swiss(""))!;
    expect(crossCheckPaymentQr(qr, { total: "100.50", currency: "CHF" }).status).toBe("unverified");
  });
});

describe("text layer that says one thing and shows another", () => {
  const it0 = (o: Partial<LayerItem>): LayerItem => ({ str: "Total", x: 50, y: 700, w: 30, h: 10, page: 1, pageW: 595, pageH: 842, ...o });
  it("an ordinary layer has no risks", () => {
    expect(scanTextLayer([it0({}), it0({ str: "1.209,99", x: 400 }), it0({ str: "Page 1 of 2", y: 20 })])).toEqual([]);
  });
  it("finds figures overlaid on one another, too small to see, or off the page", () => {
    const kinds = scanTextLayer([it0({ str: "1.209,99", x: 400, y: 100 }), it0({ str: "9.209,99", x: 400.5, y: 100.4 }), it0({ str: "0,01", h: 0.5, x: 10, y: 10 }), it0({ str: "5.000,00", x: 900 })]).map((r) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(["overlay", "tiny", "offpage"]));
  });
  it("finds hidden characters and look-alike digits inside a figure, and leaves words alone", () => {
    const r = scanTextLayer([it0({ str: "1​209,99" }), it0({ str: "١٢٠٩,٩٩", x: 300 }), it0({ str: "1２09,99", x: 350 }), it0({ str: "Invoice​", x: 100 }), it0({ str: "1O9,99", x: 200 })]);
    expect(r.filter((x) => x.kind === "invisible")).toHaveLength(1);
    expect(r.filter((x) => x.kind === "lookalike").length).toBeGreaterThanOrEqual(2);
    expect(r.some((x) => x.text.startsWith("Invoice"))).toBe(false);
  });
  it("does not call an ordinary reference or word a look-alike figure", () => {
    const r = scanTextLayer([it0({ str: "INV2211" }), it0({ str: "Order12", x: 100 }), it0({ str: "SOB 12", x: 200 }), it0({ str: "Zone B 5", x: 300 })]);
    expect(r.filter((x) => x.kind === "lookalike")).toEqual([]);
  });
  it("flags a figure split with a doubtful gap but not a clear space or touching digits", () => {
    const split = (gap: number) => scanTextLayer([it0({ str: "1", x: 100, w: 5 }), it0({ str: "209,99", x: 105 + gap, w: 30 })]).filter((r) => r.kind === "unstable").length;
    expect(split(0)).toBe(0); expect(split(1.5)).toBe(1); expect(split(8)).toBe(0);
  });
  it("is deterministic, bounded, and words its notes", () => {
    const many = Array.from({ length: 200 }, (_, i) => it0({ str: `${i}9,99`, h: 0.4, x: i * 10, y: 5 }));
    const a = scanTextLayer(many);
    expect(a).toHaveLength(20); expect(scanTextLayer(many)).toEqual(a);
    expect(layerNotes(a)[0]).toMatch(/^Check this first: page 1/);
    expect(layerNotes([])).toEqual([]);
  });
  it("names 1.234 as a figure that reads two ways", () => {
    expect(ambiguousAmounts("Total 1.234 and 1,234 and 12,34 and 1.234,56")).toEqual(["1.234", "1,234"]);
  });
});

import { scanOperators, type OpCodes } from "./text-layer-guard";

const OPS: OpCodes = { save: 1, restore: 2, setFillRGBColor: 3, setTextRenderingMode: 4, showText: 5, showSpacedText: 6, nextLineShowText: 7, nextLineSetSpacingShowText: 8 };
const glyphs = (s: string) => [[...s].map((c) => ({ unicode: c }))];
describe("figures drawn in white or invisible ink", () => {
  it("flags white and invisible digits, not black ones or white words, and restores colour after Q", () => {
    const fn = [OPS.showText, OPS.setFillRGBColor, OPS.showText, OPS.setFillRGBColor, OPS.showText, OPS.save, OPS.setTextRenderingMode, OPS.showText, OPS.restore, OPS.showText, OPS.setFillRGBColor, OPS.showText];
    const args = [glyphs("Total 100,00"), ["#ffffff"], glyphs("Total 900,00"), ["#000000"], glyphs("Black 5,00"), null, [3], glyphs("Hidden 7,00"), null, glyphs("Back 1,00"), ["#fefefe"], glyphs("Hello")];
    const r = scanOperators(1, fn, args, OPS);
    expect(r.map((x) => x.text)).toEqual(["Total 900,00", "Hidden 7,00"]);
    expect(r.every((x) => x.kind === "hidden" && x.level === "high")).toBe(true);
  });
  it("reads the spaced-text operator too", () => {
    expect(scanOperators(2, [OPS.setFillRGBColor, OPS.showSpacedText], [["#ffffff"], [[...glyphs("1")[0], -20, ...glyphs("99")[0]]]], OPS)).toHaveLength(1);
  });
});
