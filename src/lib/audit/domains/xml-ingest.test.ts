import { describe, expect, it } from "vitest";
import { extractInvoice } from "../../extraction";
import { checkSignature, validateFile } from "../../extraction/validate";
import { auditInvoice, configFromSettings } from "../engine";
import { createSeedState } from "../../data/seed";
import { CII, UBL } from "./fixtures";

const enc = (s: string) => new TextEncoder().encode(s);

describe("XML e-invoice upload", () => {
  it("accepts .xml files and checks that the content is really XML", () => {
    expect(validateFile({ name: "inv.xml", type: "text/xml", size: 900 }, { mock: false })).toBeNull();
    expect(validateFile({ name: "inv.xml", type: "image/png", size: 900 })).toMatch(/doesn't look like a real/);
    expect(checkSignature("inv.xml", enc("﻿  <?xml version='1.0'?><Invoice/>"))).toBeNull();
    expect(checkSignature("inv.xml", enc("MZ binary"))).toMatch(/don't match/);
    expect(checkSignature("inv.xml", new Uint8Array([60, 0, 1]))).toMatch(/don't match/);
  });
  it("extracts a UBL file exactly and audits it like any invoice", async () => {
    const x = await extractInvoice({ kind: "file", name: "re.xml", type: "text/xml", size: UBL().length, text: UBL() }, { defaultCurrency: "EUR" });
    expect(x).toMatchObject({ vendorName: "Stadtwerke & Co", total: "119.00", lowConfidence: [] });
    const state = createSeedState();
    const inv = { id: "x1", vendorId: "v-x", vendorName: x.vendorName, number: x.number, date: x.date, dueDate: x.dueDate, currency: x.currency, lineItems: x.lines.map((l, i) => ({ ...l, id: `l${i}` })), subtotal: x.subtotal, discounts: x.discounts, fees: x.fees, taxAmount: x.taxAmount, taxRate: x.taxRate, total: x.total, paymentStatus: "unpaid" as const, source: "upload" as const, createdAt: 1 };
    const r = auditInvoice(inv, { today: "2026-11-20", invoices: [], contractRates: [], config: configFromSettings(state.settings) });
    expect(r.findings).toEqual([]);
  });
  it("carries e-invoice arithmetic errors into the notes and reads ZUGFeRD", async () => {
    const bad = await extractInvoice({ kind: "file", name: "re.xml", type: "", size: 1, text: UBL({ tax: "21.00", payable: "125.00" }) }, { defaultCurrency: "EUR" });
    expect(bad.notes?.join(" ")).toMatch(/E-invoice check: VAT at 19%/);
    const zf = await extractInvoice({ kind: "file", name: "zf.xml", type: "", size: 1, text: CII }, { defaultCurrency: "EUR" });
    expect(zf).toMatchObject({ vendorName: "Beratung AG", number: "ZF-77", total: "428.00", taxRate: "7" });
  });
  it("refuses XML that is not an invoice or that carries entities", async () => {
    await expect(extractInvoice({ kind: "file", name: "x.xml", type: "", size: 1, text: "<Order/>" }, { defaultCurrency: "EUR" })).rejects.toThrow(/not a UBL/);
    await expect(extractInvoice({ kind: "file", name: "x.xml", type: "", size: 1, text: '<!DOCTYPE Invoice [<!ENTITY a "b">]><Invoice/>' }, { defaultCurrency: "EUR" })).rejects.toThrow(/DTD|entities|not a UBL/);
  });
});
