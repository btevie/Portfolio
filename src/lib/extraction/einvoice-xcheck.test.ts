import { describe, expect, it } from "vitest";
import { eInvoiceToExtracted, parseEInvoice } from "../audit/domains/einvoice";
import { CII, UBL } from "../audit/domains/fixtures";
import { pickInvoiceXml } from "../ingest/hybrid-pdf";
import { amountsIn, crossCheckEInvoice, xcheckNotes } from "./einvoice-xcheck";

const enc = (s: string) => new TextEncoder().encode(s);
const IBAN = "DE89370400440532013000";
const withExtras = (o: { iban?: string; tax?: string; terms?: string } = {}) => {
  let xml = UBL({ extra: `${o.terms ? `<cac:PaymentTerms><cbc:Note>${o.terms}</cbc:Note></cac:PaymentTerms>` : ""}<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>${o.iban ?? IBAN}</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>` });
  if (o.tax) xml = xml.replace("<cac:PartyLegalEntity><cbc:RegistrationName>Stadtwerke", `<cac:PartyTaxScheme><cbc:CompanyID>${o.tax}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>Stadtwerke`);
  return xml;
};
const page = (o: { total?: string; number?: string; iban?: string } = {}) => `Stadtwerke & Co\nInvoice number: ${o.number ?? "RE-2026-001"}\nStrom Arbeitspreis 400 0.25 100.00\nSubtotal 100.00\nVAT 19% 19.00\nTotal ${o.total ?? "119.00"}\nIBAN ${o.iban ?? "DE89 3704 0044 0532 0130 00"}\nPage 1 of 1`;

describe("e-invoice fields feeding the AP checks", () => {
  it("carries the seller's tax id, payment terms and bank account into the extracted invoice", () => {
    const x = eInvoiceToExtracted(parseEInvoice(withExtras({ tax: "DE 811 128 135", terms: "2/10 net 30" })));
    expect(x.paymentTerms).toBe("2/10 net 30");
    expect(x.payDetails).toMatchObject({ iban: IBAN, taxId: "DE811128135", method: "bank_transfer" });
  });
  it("reads payment terms and tax registration from a Factur-X (CII) invoice", () => {
    const xml = CII.replace("<ram:Name>Beratung AG</ram:Name>", `<ram:Name>Beratung AG</ram:Name><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE123456789</ram:ID></ram:SpecifiedTaxRegistration>`)
      .replace("<ram:SpecifiedTradePaymentTerms>", "<ram:SpecifiedTradePaymentTerms><ram:Description>2% Skonto bei Zahlung innerhalb von 10 Tagen</ram:Description>");
    const e = parseEInvoice(xml);
    expect(e).toMatchObject({ syntax: "CII", sellerTaxId: "DE123456789", paymentTerms: "2% Skonto bei Zahlung innerhalb von 10 Tagen" });
  });
});

describe("embedded XML in a hybrid PDF", () => {
  it("picks the invoice XML by content, preferring the standard file names", () => {
    const hit = pickInvoiceXml([{ name: "notes.xml", data: enc("<notes>hello</notes>") }, { name: "scan.png", data: enc("x") }, { name: "factur-x.xml", data: enc(CII) }]);
    expect(hit?.name).toBe("factur-x.xml");
    expect(parseEInvoice(hit!.xml).number).toBe("ZF-77");
  });
  it("takes a differently named attachment when its content is an invoice", () => {
    expect(pickInvoiceXml([{ name: "rechnung.XML", data: enc(UBL()) }])?.name).toBe("rechnung.XML");
  });
  it("ignores orders, empty files, non-XML files and anything oversized", () => {
    expect(pickInvoiceXml([{ name: "order-x.xml", data: enc("<rsm:SCRDMCCBDACIOMessageStructure/>") }, { name: "empty.xml", data: new Uint8Array() }, { name: "a.pdf", data: enc(UBL()) }])).toBeNull();
    expect(pickInvoiceXml([{ name: "big.xml", data: new Uint8Array(2_000_001) }])).toBeNull();
    expect(pickInvoiceXml([])).toBeNull();
  });
  it("reads a UTF-16 payload", () => {
    const u16 = new Uint8Array([0xff, 0xfe, ...[...UBL()].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]);
    expect(pickInvoiceXml([{ name: "factur-x.xml", data: u16 }])).not.toBeNull();
  });
});

describe("cross-checking the XML against the page", () => {
  it("reads amounts in every common layout, in whole minor units", () => {
    expect(amountsIn("1,234.56 and 1.234,56 and 1 234,56 and 1234.56 and 99,5 and 7")).toEqual([123456, 123456, 123456, 123456]);
    expect(amountsIn("0.07")).toEqual([7]);
  });
  const xml = parseEInvoice(withExtras());
  it("agrees when total, number and bank account match", () => {
    const c = crossCheckEInvoice(xml, page());
    expect(c.status).toBe("match");
    expect(c.items.map((i) => i.field)).toEqual(["total", "number", "iban"]);
    expect(xcheckNotes(c)[0]).toMatch(/agrees/);
  });
  it("catches a page total that differs from the XML, to the cent", () => {
    const c = crossCheckEInvoice(xml, page({ total: "190.00" }));
    expect(c.status).toBe("mismatch");
    expect(c.items[0]).toMatchObject({ field: "total", status: "mismatch", xml: "119.00", visible: "190.00" });
    expect(xcheckNotes(c)[0]).toContain("Check this first");
  });
  it("catches a different invoice number and a swapped bank account", () => {
    expect(crossCheckEInvoice(xml, page({ number: "RE-2026-999" })).items.find((i) => i.field === "number")?.status).toBe("mismatch");
    const swapped = crossCheckEInvoice(xml, page({ iban: "NL91 ABNA 0417 1643 00" }));
    expect(swapped.status).toBe("mismatch");
    expect(swapped.items.find((i) => i.field === "iban")).toMatchObject({ xml: "…3000", visible: "…4300" });
  });
  it("does not mistake a subtotal or VAT line for the total", () => {
    const c = crossCheckEInvoice(xml, "Subtotal 100.00\nTotal VAT 19.00\nTotal 119.00\nInvoice number: RE-2026-001");
    expect(c.items[0].status).toBe("match");
  });
  it("says when the XML total cannot be found, and when there is no page text", () => {
    expect(crossCheckEInvoice(xml, "Some long letter text without any amounts at all in it, sorry.").items[0].status).toBe("unverified");
    expect(crossCheckEInvoice(xml, "  ").status).toBe("no-text");
    expect(xcheckNotes({ status: "no-text", items: [] })[0]).toMatch(/no readable page text/);
  });
});

describe("VAT number, bank check digits and reverse charge", () => {
  const base = parseEInvoice(withExtras({ tax: "DE 811 128 135" }));
  const pg = (extra: string) => `${page()}\n${extra}`;
  const find = (c: ReturnType<typeof crossCheckEInvoice>, f: string) => c.items.find((i) => i.field === f);
  it("matches a VAT number printed on the page and flags a different one", () => {
    expect(find(crossCheckEInvoice(base, pg("USt-IdNr. DE 811 128 135")), "vat_id")?.status).toBe("match");
    expect(find(crossCheckEInvoice(base, pg("USt-IdNr. DE 123 456 789")), "vat_id")).toMatchObject({ status: "mismatch", visible: "DE123456789" });
  });
  it("says nothing about the VAT number when the page does not show one", () => {
    expect(find(crossCheckEInvoice(base, page()), "vat_id")).toBeUndefined();
  });
  it("flags a malformed number and a number from another country than the seller", () => {
    expect(find(crossCheckEInvoice({ ...base, sellerTaxId: "DE12" }, page()), "vat_id")?.status).toBe("mismatch");
    expect(find(crossCheckEInvoice({ ...base, sellerTaxId: "NL123456789B01", sellerCountry: "DE" }, page()), "vat_id")?.note).toMatch(/belongs to NL/);
  });
  it("flags an XML bank account whose check digits are wrong", () => {
    const bad = { ...base, payment: { ...base.payment, iban: "DE89370400440532013001" } };
    expect(crossCheckEInvoice(bad, page({ iban: "DE89370400440532013001" })).items.some((i) => i.field === "iban" && i.status === "mismatch" && /check digits/.test(i.note))).toBe(true);
  });
  it("catches reverse charge on one side only", () => {
    const rev = { ...base, vat: [{ category: "AE", rate: "0", taxable: "100.00", tax: "0.00" }] };
    expect(find(crossCheckEInvoice(rev, page()), "reverse_charge")?.status).toBe("mismatch");
    expect(find(crossCheckEInvoice(rev, pg("Reverse charge, article 196")), "reverse_charge")?.status).toBe("match");
    expect(find(crossCheckEInvoice(base, pg("Reverse charge applies")), "reverse_charge")).toMatchObject({ status: "mismatch", xml: "VAT 19.00" });
    expect(find(crossCheckEInvoice(base, page()), "reverse_charge")).toBeUndefined();
  });
  it("reports the new fields in plain words", () => {
    const c = crossCheckEInvoice(base, pg("USt-IdNr. DE 811 128 135"));
    expect(xcheckNotes(c)[0]).toMatch(/VAT number/);
  });
});

describe("false-positive guards", () => {
  const base = parseEInvoice(withExtras({ tax: "DE 811 128 135" }));
  it("does not read a word like ITEM12345678 as a VAT number", () => {
    expect(crossCheckEInvoice(base, `${page()}\nVAT included for ITEM 12345678`).items.find((i) => i.field === "vat_id")).toBeUndefined();
  });
  it("does not treat an intra-community supply (K) as a reverse charge", () => {
    const k = { ...base, vat: [{ category: "K", rate: "0", taxable: "100.00", tax: "0.00" }] };
    expect(crossCheckEInvoice(k, page()).items.find((i) => i.field === "reverse_charge")).toBeUndefined();
  });
});
