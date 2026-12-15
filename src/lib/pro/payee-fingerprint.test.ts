import { describe, expect, it } from "vitest";
import { checkPayeeDrift, driftScan, impliedBaseline, readPayDetails, baselineFromInvoice } from "../ap/payee-drift";
import { cleanDetails } from "../ap/validate";
import { bill, line, stateWith } from "./fixtures";
import { maskAccount, readExtraPayDetails, sameAccount, sameSwift } from "./payee-fingerprint";

const text = (extra: string) => `Payment: bank transfer to Acme BV. ${extra}`;
const withPay = (id: string, extra: string, over = {}) => bill({ id, vendorId: "v-t", lineItems: [line(text(extra), "1", "1", "1", { id: `l-${id}` })], ...over });
const GOOD = "IBAN NL91 ABNA 0417 1643 00, BIC ABNANL2A, Account number 0417164300, Sort code 20-00-00, VAT NL123456789B01, remittance advice to ap@acme.nl";

describe("reading payment instructions", () => {
  it("finds BIC, account with sort code, tax ID and remittance address", () => {
    expect(readExtraPayDetails(GOOD)).toEqual({ swift: "ABNANL2A", account: "200000|0417164300", taxId: "NL123456789B01", remitEmail: "ap@acme.nl" });
  });
  it("needs the label, so ordinary words and numbers are not read as accounts", () => {
    expect(readExtraPayDetails("Invoice 20260101 for Customer Support. BIC overview. tax invoice 2026")).toEqual({});
    expect(readExtraPayDetails("SWIFT: ABNANL2A")).toEqual({ swift: "ABNANL2A" });
    expect(readExtraPayDetails("swift: abnanl2a")).toEqual({});
  });
  it("hostile text does not hang", () => {
    const t = Date.now();
    readExtraPayDetails(`account ${"1 ".repeat(40_000)}`); readExtraPayDetails(`VAT ${"A.".repeat(40_000)}`);
    expect(Date.now() - t).toBeLessThan(1500);
  });
  it("compares a BIC with or without its branch code, and accounts when only one side has a sort code", () => {
    expect(sameSwift("ABNANL2A", "abnanl2a")).toBe(true);
    expect(sameSwift("DEUTDEFF", "DEUTDEFF500")).toBe(true);
    expect(sameSwift("DEUTDEFF500", "DEUTDEFF600")).toBe(false);
    expect(sameAccount("200000|123456", "|123456")).toBe(true);
    expect(sameAccount("200000|123456", "300000|123456")).toBe(false);
    expect(maskAccount("200000|12345678")).toBe("…5678");
  });
  it("is part of a bill's payment details, typed values winning", () => {
    expect(readPayDetails(withPay("a", GOOD))).toMatchObject({ iban: "NL91ABNA0417164300", swift: "ABNANL2A", taxId: "NL123456789B01", remitEmail: "ap@acme.nl" });
    expect(readPayDetails(withPay("a", GOOD, { payDetails: { swift: "ingbnl2a" } })).swift).toBe("INGBNL2A");
  });
});

describe("holds when instructions change", () => {
  const base = baselineFromInvoice(withPay("p", GOOD), "2026-10-01")!;
  const hold = (extra: string) => checkPayeeDrift(withPay("n", extra), base);
  it("matches identical details", () => { expect(hold(GOOD)).toMatchObject({ status: "match", hold: false }); });
  it("flags a changed bank, account, tax ID and remittance address as high-priority holds", () => {
    for (const [change, field] of [[GOOD.replace("ABNANL2A", "INGBNL2A"), "swift"], [GOOD.replace("0417164300 ", "0999999999 ").replace("Account number 0417164300", "Account number 0999999999"), "account"], [GOOD.replace("NL123456789B01", "NL999999999B01"), "taxId"], [GOOD.replace("ap@acme.nl", "ap@acme-pay.nl"), "remitEmail"]] as const) {
      const r = hold(change);
      expect(r.hold, field).toBe(true);
      expect(r.diffs.some((d) => d.field === field && d.severity === "high"), field).toBe(true);
      expect(r.headline).toMatch(/^Do not pay yet/);
    }
  });
  it("a new IBAN is still caught", () => { expect(hold(GOOD.replace("0417 1643 00", "0417 1643 01")).diffs.some((d) => d.field === "iban")).toBe(true); expect(hold(GOOD.replace("NL91 ABNA 0417 1643 00", "NL86 INGB 0002 4455 88")).diffs.some((d) => d.field === "iban")).toBe(true); });
  it("masks values in the explanation", () => {
    const d = hold(GOOD.replace("NL123456789B01", "NL999999999B01")).diffs.find((x) => x.field === "taxId")!;
    expect([d.expected, d.actual]).toEqual(["…789B01", "…999B01"]);
  });
});

describe("history as the baseline", () => {
  const paid = (id: string, extra: string) => withPay(id, extra, { paymentStatus: "paid", date: `2026-0${id.slice(-1)}-01` });
  it("derives it from paid bills when none was confirmed by hand, and holds a bill that differs", () => {
    const inv = [paid("p1", GOOD), paid("p2", GOOD), paid("p3", GOOD), withPay("new", GOOD.replace("ABNANL2A", "INGBNL2A"))];
    const st = stateWith(inv);
    const scan = driftScan(st.invoices, st.vendors, st.ap);
    expect(scan.new).toMatchObject({ status: "drift", hold: true, implied: true, cleared: false });
    expect(scan.new.headline).toContain("bills you paid before");
  });
  it("never uses the bill being checked, or unpaid bills, as evidence", () => {
    const inv = [withPay("u1", GOOD), withPay("u2", GOOD.replace("ABNANL2A", "INGBNL2A"))];
    expect(impliedBaseline(inv, "v-t", "u2")).toBeNull();
    const st = stateWith(inv);
    expect(driftScan(st.invoices, st.vendors, st.ap).u2.hold).toBe(false);
  });
  it("a hand-confirmed baseline wins over history", () => {
    const inv = [paid("p1", GOOD), withPay("new", GOOD.replace("ABNANL2A", "INGBNL2A"))];
    const st = stateWith(inv, { ap: { payeeBaselines: { "v-t": { ...readPayDetails(withPay("x", GOOD.replace("ABNANL2A", "INGBNL2A"))), confirmedOn: "2026-11-01" } } } });
    expect(driftScan(st.invoices, st.vendors, st.ap).new).toMatchObject({ status: "match" });
  });
  it("saved baselines with the new fields survive validation", () => {
    expect(cleanDetails({ swift: "ABNANL2A", account: "200000|0417164300", taxId: "NL123456789B01", remitEmail: "ap@acme.nl" })).toEqual({ swift: "ABNANL2A", account: "200000|0417164300", taxId: "NL123456789B01", remitEmail: "ap@acme.nl" });
    expect(cleanDetails({ swift: "<b>" })).toBeNull();
    expect(cleanDetails({ remitEmail: "a b@c" })).toBeNull();
  });
});

import { detailsSig } from "../ap/payee-drift";
describe("saved clearances keep working", () => {
  it("the fingerprint of a bill without the newer fields is what older versions stored", () => {
    expect(detailsSig({ iban: "NL91ABNA0417164300", accountSuffix: "4300", method: "bank_transfer", payee: "Acme BV" })).toBe("NL91ABNA0417164300|4300|bank_transfer|acme");
    expect(detailsSig({ iban: "X", swift: "ABNANL2A" })).toBe("X||||ABNANL2A|||");
  });
});
