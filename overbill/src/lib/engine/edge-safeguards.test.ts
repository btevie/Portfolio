import { describe, expect, it } from "vitest";
import { auditInvoice } from "../audit/engine";
import { DEFAULT_CONFIG } from "../audit/types";
import { parseCsv } from "../extraction/parsers";
import { brokenReplacements, refundsOnVoided, voidInvoice } from "../ledger/adjustments";
import { replacementChain, supersessionPosition } from "../ledger/supersede";
import type { Invoice, InvoiceLineItem } from "../types";
import { createSeedState } from "../data/seed";
import { cleanInvoiceExtras, parseStoredState } from "../data/validate-state";
import { fxSettlement, recordSettlementRate } from "./fx-settlement";
import { lineTotals, proveLine } from "./line-math";
import { dueOn, ledger } from "./ledger";
import { retentionView, validateRetention } from "./retention";
import { signed, splitSign } from "./signed";
import { totalProof } from "./total-proof";

const ln = (id: string, quantity: string, unitPrice: string, total: string, kind: "item" | "fee" = "item"): InvoiceLineItem => ({ id, description: id, quantity, unitPrice, total, kind, taxRate: "0" });
const bill = (over: Partial<Invoice> = {}): Invoice => ({
  id: "a", vendorId: "v", vendorName: "Acme Ltd", number: "A-1", date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR",
  lineItems: [ln("w", "1", "1000.00", "1000.00")], subtotal: "1000.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", taxRate: "0", total: "1000.00",
  paymentStatus: "unpaid", source: "upload", extraction: "csv", createdAt: 1, ...over,
});
const findings = (inv: Invoice) => auditInvoice(inv, { today: "2026-11-26", invoices: [inv], contractRates: [], config: DEFAULT_CONFIG }).findings;

describe("1. FX capture vs settlement", () => {
  const pinned = bill({ total: "1000.00", fx: { to: "USD", rate: "1.10", date: "2026-11-01" } });
  const withSettle = (rate: string) => ({ ...pinned, fx: { ...pinned.fx!, settledRate: rate, settledDate: "2026-11-20" } });

  it("splits the home-currency gap into overcharge and currency movement that add up exactly", () => {
    const s = fxSettlement(withSettle("1.15"), { expected: "950.00" })!;
    expect(s).toMatchObject({ expectedAtCapture: "1045.00", billedAtCapture: "1100.00", billedAtSettlement: "1150.00", priceEffect: "55.00", fxEffect: "50.00", totalGap: "105.00" });
  });
  it("a clean bill has no price effect, only movement; a falling rate is negative", () => {
    expect(fxSettlement(withSettle("1.05"))).toMatchObject({ priceEffect: "0.00", fxEffect: "-50.00", totalGap: "-50.00" });
  });
  it("is deterministic to the minor unit, including zero-decimal currencies", () => {
    const s = fxSettlement({ currency: "EUR", total: "33.33", fx: { to: "JPY", rate: "161.755", date: "2026-11-01", settledRate: "162.0025", settledDate: "2026-11-02" } })!;
    expect(s.billedAtCapture).toBe("5391");
    expect(s.billedAtSettlement).toBe("5400");
    expect(Number(s.priceEffect) + Number(s.fxEffect)).toBe(Number(s.totalGap));
  });
  it("is null until a settlement rate exists, and records it once without touching the capture", () => {
    expect(fxSettlement(pinned)).toBeNull();
    const r = recordSettlementRate([pinned], "a", "1.15", "2026-11-20");
    expect(r.ok && r.invoices[0].fx).toEqual({ to: "USD", rate: "1.10", date: "2026-11-01", settledRate: "1.15", settledDate: "2026-11-20" });
    expect(pinned.fx).toEqual({ to: "USD", rate: "1.10", date: "2026-11-01" }); // the original object is untouched
    if (r.ok) expect(recordSettlementRate(r.invoices, "a", "1.20", "2026-11-21")).toMatchObject({ ok: false });
  });
  it("refuses a bad rate, a missing pin and a settlement before capture", () => {
    expect(recordSettlementRate([bill()], "a", "1.1", "2026-11-20")).toMatchObject({ ok: false });
    expect(recordSettlementRate([pinned], "a", "0", "2026-11-20")).toMatchObject({ ok: false });
    expect(recordSettlementRate([pinned], "a", "-1.1", "2026-11-20")).toMatchObject({ ok: false });
    expect(recordSettlementRate([pinned], "a", "1.1", "2026-10-31")).toMatchObject({ ok: false });
  });
  it("survives a save and restore, and drops a malformed settlement", () => {
    expect(cleanInvoiceExtras(withSettle("1.15")).fx?.settledRate).toBe("1.15");
    expect(cleanInvoiceExtras({ ...pinned, fx: { ...pinned.fx!, settledRate: "abc", settledDate: "2026-11-20" } }).fx).toBeUndefined();
  });
});

describe("2. superseded / re-issued bills", () => {
  const orig = bill({ id: "a", number: "A-1" });
  const rev = bill({ id: "b", number: "A-1R", total: "900.00", subtotal: "900.00", lineItems: [ln("w", "1", "900.00", "900.00")], createdAt: 2 });
  const rev2 = bill({ id: "c", number: "A-1R2", total: "950.00", subtotal: "950.00", lineItems: [ln("w", "1", "950.00", "950.00")], createdAt: 3 });
  const memo = bill({ id: "m", number: "CN-1", isCredit: true, total: "1000.00", createdAt: 4 });

  it("counts only the live replacement once in open balances", () => {
    const v = voidInvoice([orig, rev], "a", "2026-11-05", { supersededBy: "b" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const l = ledger({ invoices: v.invoices, credits: [] });
    expect([l.get("a"), dueOn(l, { id: "a" }), dueOn(l, { id: "b" })]).toEqual([undefined, "0", "900.00"]);
  });
  it("follows A → B → C and a re-issue does not read as broken", () => {
    const s1 = voidInvoice([orig, rev, rev2], "a", "2026-11-05", { supersededBy: "b" });
    if (!s1.ok) throw new Error(s1.error);
    const s2 = voidInvoice(s1.invoices, "b", "2026-11-09", { supersededBy: "c" });
    if (!s2.ok) throw new Error(s2.error);
    expect(replacementChain(s2.invoices, "a")).toMatchObject({ ids: ["a", "b", "c"], end: "bill" });
    expect(brokenReplacements({ invoices: s2.invoices })).toEqual([]);
    expect(supersessionPosition({ invoices: s2.invoices }, "a")).toMatchObject({ headId: "c", headTotal: "950.00", revisionDelta: "50.00" });
  });
  it("accepts a credit memo as the replacement and reports it as such", () => {
    const v = voidInvoice([orig, memo], "a", "2026-11-05", { supersededBy: "m" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(replacementChain(v.invoices, "a")).toMatchObject({ ids: ["a", "m"], end: "credit" });
    expect(supersessionPosition({ invoices: v.invoices }, "a")).toMatchObject({ end: "credit", headTotal: "1000.00", openIfCarried: null });
    expect(ledger({ invoices: v.invoices, credits: [] }).size).toBe(0); // nothing owed on a bill its credit memo reversed
  });
  it("refuses a replacement of another vendor or currency, a voided one, or itself", () => {
    expect(voidInvoice([orig, { ...rev, vendorId: "x" }], "a", "2026-11-05", { supersededBy: "b" })).toMatchObject({ ok: false });
    expect(voidInvoice([orig, { ...rev, currency: "USD" }], "a", "2026-11-05", { supersededBy: "b" })).toMatchObject({ ok: false });
    expect(voidInvoice([orig, { ...rev, voided: { on: "2026-11-06" } }], "a", "2026-11-05", { supersededBy: "b" })).toMatchObject({ ok: false });
    expect(voidInvoice([orig], "a", "2026-11-05", { supersededBy: "a" })).toMatchObject({ ok: false });
  });
  it("names a loop or a dangling link instead of looping forever", () => {
    const loop = [{ ...orig, voided: { on: "2026-11-05", supersededBy: "b" } }, { ...rev, voided: { on: "2026-11-06", supersededBy: "a" } }];
    expect(replacementChain(loop, "a").end).toBe("cycle");
    expect(brokenReplacements({ invoices: loop }).map((x) => x.why)).toEqual(["cycle", "cycle"]);
    expect(brokenReplacements({ invoices: [{ ...orig, voided: { on: "2026-11-05", supersededBy: "gone" } }] })[0].why).toBe("missing");
  });
  it("carries a payment made on the replaced bill into the position, never into the balance by itself", () => {
    const paid = { ...orig, paidAmount: "400.00", voided: { on: "2026-11-05", supersededBy: "b" } };
    const inv = [paid, rev];
    expect(supersessionPosition({ invoices: inv }, "a")).toMatchObject({ paidOnReplaced: "400.00", revisionDelta: "-100.00", openIfCarried: "500.00" });
    expect(dueOn(ledger({ invoices: inv, credits: [] }), { id: "b" })).toBe("900.00"); // as recorded: not netted silently
    expect(refundsOnVoided({ invoices: inv })[0].text).toMatch(/A-1R/);
  });
});

describe("3. retention / holdback", () => {
  const held = (over: Partial<Invoice> = {}) => bill({ retention: { amount: "100.00", rate: "10", inTotal: true }, total: "900.00", ...over });

  it("an expected holdback taken out of the printed total is not an arithmetic gap", () => {
    expect(totalProof(held())).toMatchObject({ expected: "900.00", stated: "900.00", gap: "0.00", steps: [] });
    expect(findings(held()).some((f) => f.ruleId === "arithmetic")).toBe(false);
  });
  it("without a declared holdback the same bill is still caught", () => {
    const p = totalProof(bill({ total: "900.00" }))!;
    expect(p.gap).toBe("-100.00");
    expect(findings(bill({ total: "900.00" })).some((f) => f.ruleId === "arithmetic")).toBe(true);
  });
  it("a real error on top of the holdback is still found, and only that part", () => {
    const p = totalProof(held({ total: "850.00" }))!;
    expect(p.gap).toBe("-50.00");
    expect(p.steps).toEqual([{ key: "footing", label: expect.any(String), amount: "-50.00" }]);
  });
  it("checks the held amount against the contract rate as its own gap", () => {
    expect(retentionView(bill({ retention: { amount: "100.00", rate: "10", inTotal: true } }))).toMatchObject({ expectedAtRate: "100.00", rateGap: "0.00" });
    expect(retentionView(bill({ retention: { amount: "120.00", rate: "10", inTotal: true } }))).toMatchObject({ rateGap: "20.00" });
    expect(retentionView(bill({ retention: { amount: "100.00", inTotal: true } }))).toMatchObject({ expectedAtRate: null, rateGap: null });
  });
  it("a gross bill owes the held part later: payable now excludes it, a net bill pays in full", () => {
    const gross = bill({ retention: { amount: "100.00", inTotal: false } });
    expect(ledger({ invoices: [gross], credits: [] }).get("a")).toMatchObject({ open: "1000.00", retained: "100.00", payableNow: "900.00" });
    const net = held();
    expect(ledger({ invoices: [net], credits: [] }).get("a")).toMatchObject({ open: "900.00", retained: "100.00", payableNow: "900.00" });
  });
  it("a release makes the released part payable and flags an overdue release", () => {
    const r = bill({ retention: { amount: "100.00", inTotal: false, releaseOn: "2026-12-01", releasedAmount: "40.00", releasedOn: "2026-12-02" } });
    expect(ledger({ invoices: [r], credits: [] }).get("a")).toMatchObject({ retained: "60.00", payableNow: "940.00" });
    expect(retentionView(r, "2026-12-10")).toMatchObject({ released: "40.00", outstanding: "60.00", releaseDue: true });
    expect(retentionView(r, "2026-11-20")!.releaseDue).toBe(false);
  });
  it("never holds back more than is still open", () => {
    const paid = bill({ paymentStatus: "paid", retention: { amount: "100.00", inTotal: false } });
    expect(ledger({ invoices: [paid], credits: [] }).get("a")).toMatchObject({ open: "0.00", retained: "0.00", payableNow: "0.00" });
  });
  it("validates what is typed and what is restored", () => {
    expect(validateRetention(bill(), { amount: "0", inTotal: true })).not.toBeNull();
    expect(validateRetention(bill(), { amount: "10", rate: "120", inTotal: true })).not.toBeNull();
    expect(validateRetention(bill(), { amount: "10", releasedAmount: "11", inTotal: true })).not.toBeNull();
    expect(validateRetention(bill(), { amount: "10", rate: "5", inTotal: false })).toBeNull();
    expect(cleanInvoiceExtras(held()).retention).toBeDefined();
    expect(cleanInvoiceExtras({ ...held(), retention: { amount: "-5", inTotal: true } }).retention).toBeUndefined();
  });
});

describe("4. negative, credit and zero-value lines", () => {
  const mixed = () => bill({
    lineItems: [ln("a", "2", "500.00", "1000.00"), ln("c", "1", "-150.00", "-150.00"), ln("z", "3", "0.00", "0.00")],
    subtotal: "850.00", total: "850.00",
  });

  it("reads every accounting spelling of a negative, and never guesses on conflicts", () => {
    for (const raw of ["-5.00", "−5.00", "(5.00)", "5.00-", "5.00 CR", "CR 5.00", "(-5.00)"]) expect(splitSign(raw), raw).toEqual({ negative: true, core: "5.00" });
    for (const raw of ["5.00", "+5.00", "5.00 DR"]) expect(splitSign(raw), raw).toMatchObject({ negative: false });
    for (const raw of ["--5", "5-5", "-5 DR", "+5 CR", "(5", "", "  "]) expect(splitSign(raw), raw).toBeNull();
    expect(signed("0.00", true)).toBe("0.00");
  });
  it("keeps the sign through the CSV import, line by line", () => {
    const r = parseCsv("description,quantity,unit_price,line_total\nWork,2,500.00,\nLoyalty credit,1,(150.00),\nFree setup,1,0,\nRefund,1,10.00,10.00-", "EUR");
    expect(r.lines.map((l) => [l.unitPrice, l.total])).toEqual([["500.00", "1000.00"], ["-150.00", "-150.00"], ["0", "0.00"], ["10.00", "-10.00"]]);
    expect(r.subtotal).toBe("840.00");
    expect(r.total).toBe("840.00");
  });
  it("refuses two negatives on one line, and a bill that nets below zero", () => {
    expect(() => parseCsv("description,quantity,unit_price\nX,-1,-5.00", "EUR")).toThrow(/both negative/);
    expect(() => parseCsv("description,quantity,unit_price\nX,1,5.00\nY,1,-9.00", "EUR")).toThrow(/less than zero/);
  });
  it("a negative times a zero is zero, never negative zero", () => {
    expect(parseCsv("description,quantity,unit_price\nX,0,-5.00\nY,1,5.00", "EUR").lines[0].total).toBe("0.00");
  });
  it("proves each line: charge, credit, zero, reversed sign, and a charge on a zero-value line", () => {
    expect(proveLine(ln("a", "2", "500.00", "1000.00"), "EUR")).toMatchObject({ sign: "charge", delta: "0.00", flipped: false });
    expect(proveLine(ln("c", "1", "-150.00", "-150.00"), "EUR")).toMatchObject({ sign: "credit", delta: "0.00", flipped: false });
    expect(proveLine(ln("z", "3", "0.00", "0.00"), "EUR")).toMatchObject({ sign: "zero", delta: "0.00", zeroBilled: false });
    expect(proveLine(ln("f", "1", "-150.00", "150.00"), "EUR")).toMatchObject({ flipped: true, delta: "300.00" });
    expect(proveLine(ln("b", "5", "0.00", "7.50"), "EUR")).toMatchObject({ zeroBilled: true, delta: "7.50" });
  });
  it("totals charges and credits separately and the net does not depend on line order", () => {
    const a = lineTotals(mixed()), b = lineTotals({ ...mixed(), lineItems: [...mixed().lineItems].reverse() });
    expect(a).toMatchObject({ charges: "1000.00", credits: "-150.00", net: "850.00", zeroLines: 1, creditLines: 1 });
    expect(b.net).toBe(a.net);
  });
  it("a bill with a credit line and a zero line proves clean and raises no arithmetic finding", () => {
    expect(totalProof(mixed())).toMatchObject({ gap: "0.00", steps: [] });
    expect(findings(mixed()).filter((f) => f.ruleId === "arithmetic")).toEqual([]);
  });
  it("tax follows the credit line: the base is the net, not the gross", () => {
    const t = bill({ lineItems: [ln("a", "1", "1000.00", "1000.00"), ln("c", "1", "-200.00", "-200.00")].map((l) => ({ ...l, taxRate: "21" })), subtotal: "800.00", taxAmount: "168.00", taxRate: "21", total: "968.00" });
    expect(totalProof(t)).toMatchObject({ taxChecked: true, gap: "0.00", steps: [] });
    expect(totalProof({ ...t, taxAmount: "210.00", total: "1010.00" })!.steps.map((s) => s.key)).toContain("tax");
  });
  it("a net-zero bill (credits cancel charges) does not divide by zero", () => {
    const z = bill({ lineItems: [ln("a", "1", "100.00", "100.00"), ln("c", "1", "-100.00", "-100.00")].map((l) => ({ ...l, taxRate: "21" })), subtotal: "0.00", taxAmount: "0.00", taxRate: "21", total: "0.00" });
    expect(() => totalProof(z)).not.toThrow();
    expect(findings(z).every((f) => Number.isFinite(Number(f.amountAtRisk)))).toBe(true);
  });
  it("a reversed sign is named as such, not as a price question", () => {
    const f = findings(bill({ lineItems: [ln("w", "1", "1000.00", "1000.00"), ln("c", "1", "-150.00", "150.00")], subtotal: "1150.00", total: "1150.00" })).find((x) => x.ruleId === "arithmetic" && x.title.includes("sign"));
    expect(f?.title).toMatch(/Line sign looks reversed/);
    expect(f?.amountAtRisk).toBe("300.00");
  });
  it("a charge on a zero-value line is found", () => {
    const f = findings(bill({ lineItems: [ln("w", "1", "1000.00", "1000.00"), ln("z", "4", "0.00", "12.00")], subtotal: "1012.00", total: "1012.00" })).filter((x) => x.ruleId === "arithmetic");
    expect(f.some((x) => x.amountAtRisk === "12.00")).toBe(true);
  });
  it("a saved bill with a credit line, a holdback and a settlement rate survives a full save and restore", () => {
    const full = { ...mixed(), retention: { amount: "100.00", inTotal: false }, fx: { to: "USD" as const, rate: "1.1", date: "2026-11-01", settledRate: "1.2", settledDate: "2026-11-09" } };
    const back = parseStoredState(JSON.stringify({ ...createSeedState(), invoices: [full] }))!;
    expect(back.dropped).toBe(0);
    expect(back.state.invoices[0]).toEqual(full);
  });
});
