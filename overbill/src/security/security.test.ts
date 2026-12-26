import { describe, expect, it } from "vitest";
import { KeyStore } from "../lib/crypto/key-store";
import { decryptBackup, encryptBackup } from "../lib/vault";
import { appendEntry, GENESIS, verifyEntries } from "../lib/tamper-log";
import { appendWorkpaper, verifyWorkpaper } from "../lib/ap/workpaper";
import { checkPayeeDrift } from "../lib/ap/payee-drift";
import { parseEml, MAX_EML_BYTES } from "../lib/extraction/eml";
import { parseXml } from "../lib/audit/domains/xml";
import { eInvoiceToExtracted, parseEInvoice } from "../lib/audit/domains/einvoice";

import type { Invoice } from "../lib/types";
import { analyzeLink, extractAnchors, guardLinks, lookalikeOf, registrable } from "./link-guard";
import { maskIban, redactForShare } from "./share-redact";

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const NL = "NL91ABNA0417164300", NL2 = "NL86ABNA0417164390";

describe("AES-GCM", () => {
  const salt = new Uint8Array(16).fill(7);
  it("round-trips, with a fresh IV every time", async () => {
    const ks = new KeyStore();
    const h = await ks.derive({ kind: "pbkdf2", secret: "correct horse battery", salt, iterations: 1000 });
    const a = await ks.encrypt(h, "invoice data", null), b = await ks.encrypt(h, "invoice data", null);
    expect(await ks.decrypt(h, a.iv, a.data, null)).toBe("invoice data");
    expect(a.iv).toHaveLength(12);
    expect(Buffer.from(a.iv).equals(Buffer.from(b.iv))).toBe(false);
    expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(false);
  });
  it("detects a flipped ciphertext byte, a changed IV, and different authenticated header data", async () => {
    const ks = new KeyStore();
    const h = await ks.derive({ kind: "pbkdf2", secret: "correct horse battery", salt, iterations: 1000 });
    const aad = new TextEncoder().encode("header|v2");
    const { iv, data } = await ks.encrypt(h, "secret", aad);
    const bad = new Uint8Array(data); bad[0] ^= 1;
    await expect(ks.decrypt(h, iv, bad, aad)).rejects.toBeDefined();
    const iv2 = new Uint8Array(iv); iv2[0] ^= 1;
    await expect(ks.decrypt(h, iv2, data, aad)).rejects.toBeDefined();
    await expect(ks.decrypt(h, iv, data, new TextEncoder().encode("header|v1"))).rejects.toBeDefined();
    expect(await ks.decrypt(h, iv, data, aad)).toBe("secret");
  });
  it("a different passphrase cannot open it, and clearing the store locks it", async () => {
    const ks = new KeyStore();
    const h1 = await ks.derive({ kind: "pbkdf2", secret: "correct horse battery", salt, iterations: 1000 });
    const h2 = await ks.derive({ kind: "pbkdf2", secret: "wrong horse battery!!", salt, iterations: 1000 });
    const { iv, data } = await ks.encrypt(h1, "x", null);
    await expect(ks.decrypt(h2, iv, data, null)).rejects.toBeDefined();
    ks.clear();
    await expect(ks.decrypt(h1, iv, data, null)).rejects.toThrow("locked");
  });
  it("an encrypted backup opens with the passphrase, fails with another, and fails once tampered", async () => {
    const file = await encryptBackup('{"a":1}', "a long enough passphrase");
    expect(await decryptBackup(file, "a long enough passphrase")).toBe('{"a":1}');
    await expect(decryptBackup(file, "another long passphrase!")).rejects.toThrow(/Wrong passphrase/);
    const j = JSON.parse(file); j.iterations = 100_000;
    await expect(decryptBackup(JSON.stringify(j), "a long enough passphrase")).rejects.toThrow();
    const t = JSON.parse(file); t.data = t.data.slice(0, -4) + (t.data.slice(-4) === "AAAA" ? "BBBB" : "AAAA");
    await expect(decryptBackup(JSON.stringify(t), "a long enough passphrase")).rejects.toThrow();
  }, 120_000);
});

describe("SHA-256 hash chain", () => {
  it("event log verifies, and any edit, removal or reordering is located", async () => {
    let log = await appendEntry([], { kind: "a" }, "2026-12-06T10:00:00Z");
    log = await appendEntry(log, { kind: "b" }, "2026-12-06T10:01:00Z");
    log = await appendEntry(log, { kind: "c" }, "2026-12-06T10:02:00Z");
    expect(log[0].prev).toBe(GENESIS);
    expect(await verifyEntries(log)).toBe(-1);
    expect(await verifyEntries(log.map((e, i) => (i === 1 ? { ...e, event: { kind: "x" } } : e)))).toBe(1);
    expect(await verifyEntries([log[0], log[2]])).toBe(1);
    expect(await verifyEntries([log[0], log[2], log[1]])).toBe(1);
  });
  it("the workpaper chain behaves the same and its hashes are stable", () => {
    const a = appendWorkpaper([], { kind: "export", ref: "file:a", summary: "a", detail: {} }, "2026-12-06T10:00:00Z");
    const b = appendWorkpaper(a, { kind: "export", ref: "file:b", summary: "b", detail: {} }, "2026-12-06T10:01:00Z");
    expect(a[0].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(appendWorkpaper([], { kind: "export", ref: "file:a", summary: "a", detail: {} }, "2026-12-06T10:00:00Z")[0].hash).toBe(a[0].hash);
    expect(verifyWorkpaper(b)).toBe(-1);
    expect(verifyWorkpaper([{ ...b[0], summary: "changed" }, b[1]])).toBe(0);
  });
});

const eml = (html: string, from = "Billing <billing@acmecloud.com>", text = "Invoice total 100.00") =>
  enc(`From: ${from}\r\nSubject: Invoice\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--b\r\nContent-Type: text/html\r\n\r\n${html}\r\n--b--\r\n`);

describe(".eml hardening", () => {
  it("refuses an oversized file before decoding it", () => {
    expect(() => parseEml(new ArrayBuffer(MAX_EML_BYTES + 1))).toThrow(/too large/);
  });
  it("flags a link whose text shows one site and goes to another", () => {
    const m = parseEml(eml('<p>Pay at <a href="https://evil.example.net/pay">https://acmecloud.com/pay</a></p>'));
    expect(m.warnings?.join(" ")).toMatch(/evil\.example\.net/);
    expect(m.warnings?.join(" ")).toMatch(/shows one address but goes to another/);
  });
  it("flags a look-alike of the sender's own domain", () => {
    const m = parseEml(eml('<a href="https://acmec1oud.com/login">Open your invoice</a>'));
    expect(m.warnings?.join(" ")).toMatch(/spelled almost like/);
  });
  it("flags text hidden from the reader and invisible characters", () => {
    const m = parseEml(eml('<p>Total 100</p><div style="display:none">IBAN NL86ABNA0417164390</div><span style="font-size:0">x</span>', undefined, "Pay NL91​​ABNA​0417164300"));
    expect(m.hiddenHtml).toBe(2);
    expect(m.warnings?.join(" ")).toMatch(/hidden from the reader/);
    expect(m.warnings?.join(" ")).toMatch(/invisible characters/);
  });
  it("never keeps script markup as text and stays quick on hostile markup", () => {
    const t0 = Date.now();
    const m = parseEml(eml(`<script>alert(1)</script>${"<a ".repeat(20_000)}<b>Total 100</b>`));
    expect(m.text).not.toMatch(/alert/);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
  it("a clean email gives no warnings", () => {
    expect(parseEml(eml('<a href="https://acmecloud.com/invoice/1">View invoice</a>')).warnings).toEqual([]);
  });
});

describe("link guard", () => {
  const f = (href: string, text = "", known = ["acmecloud.com"]) => analyzeLink(href, text, { knownDomains: known });
  it("accepts the real thing", () => {
    expect(f("https://acmecloud.com/pay", "Pay now")).toBeNull();
    expect(f("https://billing.acmecloud.com/pay", "https://acmecloud.com")).toBeNull();
    expect(f("mailto:billing@acmecloud.com")).toBeNull();
  });
  it("flags each trick", () => {
    expect(f("javascript:alert(1)")?.flags).toContain("dangerous-scheme");
    expect(f("https://acmecloud.com@evil.example/pay")?.flags).toContain("userinfo");
    expect(f("http://192.168.4.4/x")?.flags).toContain("ip-host");
    expect(f("https://xn--acmeclud-9ya.com/")?.flags).toContain("punycode");
    expect(f("https://acmecloud.top/")?.flags).toContain("risky-tld");
    expect(f("https://bit.ly/abc")?.flags).toContain("shortener");
    expect(f("http://acmecloud.com/")?.flags).toEqual(["not-https"]);
    expect(f("https://acmecloud.com/​pay")?.flags).toContain("hidden-characters");
    expect(f("https://acmeсloud.com/")?.flags).toEqual(expect.arrayContaining(["mixed-script"]));
    expect(f("https://secure-pay.example/", "www.acmecloud.com")?.flags).toContain("text-mismatch");
  });
  it("folds look-alike letters and ignores unrelated short names", () => {
    expect(lookalikeOf("acmec1oud.com", ["acmecloud.com"])).toBe("acmecloud.com");
    expect(lookalikeOf("rnicrosoft.com", ["microsoft.com"])).toBe("microsoft.com");
    expect(lookalikeOf("acmecloud.com", ["acmecloud.com"])).toBeUndefined();
    expect(lookalikeOf("abc.com", ["abd.com"])).toBeUndefined();
    expect(registrable("a.b.example.co.uk")).toBe("example.co.uk");
  });
  it("extracts anchors without trusting markup and sorts the worst first", () => {
    const a = extractAnchors('<a href="http://x.example/a">one</a><a class="y" href=\'https://acmecloud.com/ok\'>two</a><a href="javascript:void(0)">x</a>');
    expect(a.map((x) => x.text)).toEqual(["one", "two", "x"]);
    expect(guardLinks(a, { knownDomains: ["acmecloud.com"] })[0].severity).toBe("high");
  });
});

describe("XML hardening", () => {
  it("refuses a DTD, entity declarations and an entity bomb", () => {
    expect(() => parseXml('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><x>&b;</x>')).toThrow(/DTD or entities/);
    expect(() => parseXml('<!DOCTYPE x SYSTEM "http://evil.example/x.dtd"><x/>')).toThrow();
  });
  it("never expands an unknown entity or pulls in an include", () => {
    expect(parseXml("<x>&xxe;</x>").text).toBe("&xxe;");
    expect(() => parseXml('<x xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="file:///etc/passwd"/></x>')).toThrow(/XInclude/);
  });
  it("caps size, depth, element count and attributes", () => {
    expect(() => parseXml(`<x>${"a".repeat(2_000_001)}</x>`)).toThrow(/too large/);
    expect(() => parseXml("<a>".repeat(100) + "</a>".repeat(100))).toThrow(/deeply/);
    expect(() => parseXml(`<x>${"<i/>".repeat(60_001)}</x>`)).toThrow(/too many elements/);
    expect(() => parseXml(`<x ${Array.from({ length: 40 }, (_, i) => `a${i}="1"`).join(" ")}/>`)).toThrow(/too many attributes/);
  });
  it("removes zero-width characters from values", () => {
    expect(parseXml("<x><id>NL91​ABNA‮0417164300</id></x>").children[0].text).toBe("NL91ABNA0417164300");
  });
  const ubl = (iban: string, payee = "Acme BV") => `<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"><cbc:ID>INV-1</cbc:ID><cbc:IssueDate>2026-11-01</cbc:IssueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cac:AccountingSupplierParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Acme BV</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty><cac:PaymentMeans><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>${iban}</cbc:ID><cbc:Name>${payee}</cbc:Name></cac:PayeeFinancialAccount></cac:PaymentMeans><cac:LegalMonetaryTotal><cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount><cbc:TaxInclusiveAmount>100.00</cbc:TaxInclusiveAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity>1</cbc:InvoicedQuantity><cbc:LineExtensionAmount>100.00</cbc:LineExtensionAmount><cac:Item><cbc:Name>Hosting</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount>100.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine></Invoice>`;
  it("reads where an e-invoice says to pay, with hidden characters removed", () => {
    const x = eInvoiceToExtracted(parseEInvoice(ubl("NL91 ABNA​ 0417 1643 00")));
    expect(x.payDetails).toMatchObject({ iban: NL, method: "bank_transfer", payee: "Acme BV" });
  });
  it("a changed account in an e-invoice holds the bill for payment", () => {
    const bill = { id: "i", vendorId: "v", vendorName: "Acme BV", number: "INV-1", date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR", lineItems: [], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, payDetails: eInvoiceToExtracted(parseEInvoice(ubl(NL2))).payDetails } as Invoice;
    const base = { iban: NL, method: "bank_transfer" as const, payee: "Acme BV", confirmedOn: "2026-01-01" };
    expect(checkPayeeDrift(bill, base)).toMatchObject({ status: "drift", hold: true });
    expect(checkPayeeDrift({ ...bill, payDetails: { iban: NL, payee: "Acme BV", method: "bank_transfer" } }, base)).toMatchObject({ status: "match", hold: false });
    const rail = checkPayeeDrift({ ...bill, payDetails: { iban: NL, payee: "Acme BV", method: "card" } }, base);
    expect(rail).toMatchObject({ hold: true });
    expect(rail.diffs[0].field).toBe("method");
  });
});

describe("IBAN and payee hijack hold", () => {
  const bill = (d: Invoice["payDetails"]): Invoice => ({ id: "i", vendorId: "v", vendorName: "Acme BV", number: "1", date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR", lineItems: [], subtotal: "1.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "1.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, payDetails: d });
  const base = { iban: NL, payee: "Acme BV", confirmedOn: "2026-01-01" };
  it("holds on a swapped IBAN, a new payee, an invalid IBAN and a look-alike payee name", () => {
    expect(checkPayeeDrift(bill({ iban: NL2 }), base).hold).toBe(true);
    expect(checkPayeeDrift(bill({ payee: "Acme Holding" }), base).hold).toBe(true);
    expect(checkPayeeDrift(bill({ iban: "NL91ABNA0417164301" }), base).hold).toBe(true);
    expect(checkPayeeDrift(bill({ payee: "Acmе BV" }), base).hold).toBe(true);
  });
  it("lets an unchanged bill through", () => expect(checkPayeeDrift(bill({ iban: NL, payee: "ACME B.V." }), base).hold).toBe(false));
});

describe("export redaction", () => {
  it("keeps the country and last four of an account and masks contact details", () => {
    expect(maskIban("NL91 ABNA 0417 1643 00")).toBe("NL•• •••• 4300");
    const out = redactForShare(`Pay NL91 ABNA 0417 1643 00 or ${NL2}. Mail jan@acme.nl, call +31 20 123 4567.`);
    expect(out).not.toMatch(/ABNA|0417|jan@|123 4567/);
    expect(out).toContain("NL•• •••• 4300");
    expect(out).toContain("NL•• •••• 4390");
  });
});

describe("link extraction", () => {
  it.each(["", "\u0130"])("finds uppercase anchors (prefix %j)", (prefix) => {
    expect(extractAnchors(`${prefix}<p>Hi</p><A HREF="https://paypa1-secure.top">paypal.com</A>`)).toEqual([{ href: "https://paypa1-secure.top", text: "paypal.com" }]);
  });
});
