import { describe, expect, it } from "vitest";
import { bill, line } from "../pro/fixtures";
import { cleanAp } from "./validate";
import { checkPayeeDrift } from "./payee-drift";
import { isRemittanceHeld, remittanceReview, remittanceScan, wordingCues } from "./remittance-alerts";
import type { ApState, Invoice } from "../types";

const A = "DE89370400440532013000", B = "NL91ABNA0417164300", C = "GB82WEST12345698765432";
const paid = (iban: string, over: Partial<Invoice> = {}) => bill({ paymentStatus: "paid", date: "2026-09-01", payDetails: { iban }, ...over });
const review = (inv: Invoice, all: Invoice[], ap?: ApState) => remittanceReview(inv, [...all, inv], [], ap);

describe("remittance mutation alerts", () => {
  it("is clear when the account matches earlier bills and the wording is ordinary", () => {
    const r = review(bill({ id: "new", payDetails: { iban: A } }), [paid(A), paid(A, { date: "2026-10-01" })]);
    expect(r).toMatchObject({ level: "clear", hold: false, alerts: [] });
  });

  it("goes critical when a changed account comes with a bank-change notice and a rush", () => {
    const now = bill({ id: "new", payDetails: { iban: B }, lineItems: [line("Our bank details have changed, pay immediately", "1", "100.00", "100.00")] });
    const r = review(now, [paid(A), paid(A, { date: "2026-10-01" })]);
    const codes = r.alerts.map((a) => a.code);
    expect(r.level).toBe("critical");
    expect(r.hold).toBe(true);
    expect(codes).toEqual(expect.arrayContaining(["iban_changed", "bank_change_notice", "urgency"]));
    expect(r.headline).toMatch(/^Do not pay yet/);
  });

  it("a rush cue alone is noted but does not hold the bill", () => {
    const r = review(bill({ id: "new", payDetails: { iban: A }, lineItems: [line("Final notice: pay within 24 hours", "1", "1.00", "1.00")] }), [paid(A)]);
    expect(r.alerts.map((a) => a.code)).toEqual(["urgency"]);
    expect(r.level).toBe("review");
    expect(r.hold).toBe(false);
  });

  it("flags an account no earlier bill carried even when nothing was ever paid (no baseline)", () => {
    const earlier = bill({ id: "old", paymentStatus: "unpaid", payDetails: { iban: A } });
    const r = review(bill({ id: "new", payDetails: { iban: B } }), [earlier]);
    expect(r.drift.status).toBe("no_baseline");
    expect(r.alerts.map((a) => a.code)).toContain("not_in_history");
    expect(r.hold).toBe(true);
  });

  it("does not repeat a field the baseline comparison already flagged", () => {
    const r = review(bill({ id: "new", payDetails: { iban: B } }), [paid(A)]);
    expect(r.alerts.filter((a) => a.field === "iban")).toHaveLength(1);
  });

  it("flags an account that is already on another vendor's bill", () => {
    const other = bill({ id: "o", vendorId: "v-other", vendorName: "Other Co", payDetails: { iban: C }, paymentStatus: "paid" });
    const r = review(bill({ id: "new", payDetails: { iban: C } }), [other]);
    expect(r.alerts.map((a) => a.code)).toContain("used_by_other_vendor");
    expect(r.hold).toBe(true);
  });

  it("compares tax or VAT numbers with the confirmed baseline and checks the shape of a European one", () => {
    const ap: ApState = { payeeBaselines: { "v-t": { taxId: "NL123456789B01", confirmedOn: "2026-01-01" } } };
    const changed = review(bill({ id: "new", payDetails: { taxId: "NL987654321B01" } }), [], ap);
    expect(changed.alerts.map((a) => a.code)).toContain("tax_id_changed");
    const odd = review(bill({ id: "new2", payDetails: { taxId: "DE12345" } }), [], { payeeBaselines: { "v-t": { taxId: "DE12345", confirmedOn: "2026-01-01" } } });
    expect(odd.alerts.map((a) => a.code)).toContain("tax_id_format");
    expect(odd.hold).toBe(false); // a format doubt alone is a note, not a hold
  });

  it("an invalid account is critical when the bill also silences you", () => {
    const bad = "DE89370400440532013001";
    const r = review(bill({ id: "new", payDetails: { iban: bad }, lineItems: [line("Please do not call to confirm", "1", "1.00", "1.00")] }), []);
    expect(r.alerts.map((a) => a.code)).toEqual(expect.arrayContaining(["iban_invalid", "secrecy"]));
    expect(r.level).toBe("critical");
  });

  it("a check done with the vendor clears exactly these details, and no others", () => {
    const hist = [paid(A)];
    const now = bill({ id: "new", payDetails: { iban: B } });
    const drift = checkPayeeDrift(now, { iban: A, confirmedOn: "2026-01-01" });
    const ap: ApState = { verified: { new: { sig: drift.sig, on: "2026-12-01" } } };
    const r = review(now, hist, ap);
    expect(r.cleared).toBe(true);
    expect(isRemittanceHeld(r)).toBe(false);
    const changed = review(bill({ id: "new", payDetails: { iban: C } }), hist, ap);
    expect(isRemittanceHeld(changed)).toBe(true);
  });

  it("a hold that has no baseline difference can still be cleared with the same check", () => {
    const earlier = bill({ id: "old", payDetails: { iban: A } }), now = bill({ id: "new", payDetails: { iban: B } });
    const held = review(now, [earlier]);
    expect(isRemittanceHeld(held)).toBe(true);
    const cleared = review(now, [earlier], { verified: { new: { sig: held.drift.sig, on: "2026-12-01" } } });
    expect(isRemittanceHeld(cleared)).toBe(false);
  });

  it("scans only unpaid, non-credit, non-voided bills and is deterministic", () => {
    const all = [paid(A), bill({ id: "u", payDetails: { iban: B } }), bill({ id: "c", isCredit: true }), bill({ id: "v", voided: { on: "2026-11-02" } })];
    const a = remittanceScan(all, [], undefined), b = remittanceScan(all, [], undefined);
    expect(Object.keys(a)).toEqual(["u"]);
    expect(a).toEqual(b);
  });

  it("reads cues in other wording and never from the bill number alone being harmless", () => {
    expect(wordingCues("Nieuw rekeningnummer vanaf 1 december").map((c) => c.code)).toEqual(["bank_change_notice"]);
    expect(wordingCues("Please keep this strictly confidential").map((c) => c.code)).toEqual(["secrecy"]);
    expect(wordingCues("Monthly hosting, 3 seats")).toEqual([]);
  });

  it("the gate confirmations survive a backup restore only when well formed", () => {
    const r = cleanAp({ gateOk: { a: { sig: "s", reason: "Checked by phone", on: "2026-12-01" }, b: { sig: "s", reason: "  ", on: "2026-12-01" }, c: { sig: "s", reason: "ok", on: "not a date" } }, gateLimits: { EUR: "5000", usd: "1", GBP: "-1" } });
    expect(r.ap?.gateOk).toEqual({ a: { sig: "s", reason: "Checked by phone", on: "2026-12-01" } });
    expect(r.ap?.gateLimits).toEqual({ EUR: "5000" });
    expect(r.dropped).toBe(4);
  });
});
