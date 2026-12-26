import { caseFileText } from "./case-file";
import type { CreditPosition } from "./credits";
import { triageQueue } from "./insights/triage";
import { createSeedState } from "./data/seed";
import { D, formatMoney } from "./audit/money";
import { describe, expect, it } from "vitest";
import { debitIncreases, parseBankCsv } from "./direct-debit";
import { parseStatement, vendorCurrency } from "./recon/reconcile";
import { detectSubs } from "./subs/engine";
import type { Invoice } from "./types";

const bill = (date: string, total: string) => ({ id: date, vendorId: "v", vendorName: "Gym", currency: "GBP", date, total, number: date, lines: [], isCredit: false, medical: false, lineItems: [] }) as unknown as Invoice;

describe("direct-debit watch", () => {
  it("only offers a refund for what the bank calls a direct debit", () => {
    const csv = "date,description,amount\n2026-01-02,Shop card payment,-20.00\n2026-02-02,Shop card payment,-40.00\n2026-01-03,SEPA incasso Energy,-50.00\n2026-02-03,SEPA incasso Energy,-60.00\n";
    const alerts = debitIncreases(parseBankCsv(csv, "negative-out"), "2026-02-10");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ increase: "10.00", confirmed: true });
  });
  it("says so when the file does not tell how it was paid", () => {
    const alerts = debitIncreases(parseBankCsv("date,description,amount\n2026-01-03,Energy,-50.00\n2026-02-03,Energy,-60.00\n", "negative-out"), "2026-02-10");
    expect(alerts[0]?.confirmed).toBe(false);
  });
});

describe("statements", () => {
  it("reads day-first dates and comma decimals", () => {
    const r = parseStatement("05-10-2026; INV-1; Hosting; 1.234,56\n06/10/2026; ; Payment; -1.234,56");
    expect(r.error).toBeUndefined();
    expect(r.lines.map((l) => [l.date, l.amount, l.kind])).toEqual([["2026-10-05", "1234.56", "charge"], ["2026-10-06", "1234.56", "payment"]]);
  });
  it("takes the vendor's own currency", () => {
    expect(vendorCurrency([bill("2026-01-01", "1.00")], "v", "EUR")).toBe("GBP");
    expect(vendorCurrency([], "v", "EUR")).toBe("EUR");
  });
});

describe("stopped subscriptions", () => {
  const bills = [bill("2026-01-05", "30.00"), bill("2026-02-05", "30.00"), bill("2026-03-05", "30.00")];
  it("marks one with no recent bill, not one still arriving", () => {
    expect(detectSubs(bills, [], "2026-09-01")[0]?.lapsed).toBe("2026-03-05");
    expect(detectSubs(bills, [], "2026-04-10")[0]?.lapsed).toBeUndefined();
  });
});

describe("later letters", () => {
  it("take off money already back, even before a dispute was logged", async () => {
    const { stageLetter } = await import("./dispute-stages");
    const inv = { id: "i", vendorId: "v", vendorName: "Gym", currency: "EUR", date: "2026-01-01", number: "7", total: "100.00" } as unknown as Invoice;
    const finding = { id: "f", title: "Overcharge", amountAtRisk: "30.00", evidence: [], difference: "30.00" } as unknown as import("./types").AuditFinding;
    const prior = { events: [], recoveredAmount: "10.00", appliedAmount: "0.00" } as unknown as import("./types").RecoveryRecord;
    const letter = stageLetter("day14", inv, finding, "A", prior, "2026-02-01");
    expect(letter?.body).toContain("20.00");
  });
});

describe("case evidence and the one review screen", () => {
  it("lists a linked credit note without adding it to the case figures", () => {
    const r = { id: "c", vendorId: "v", vendorName: "Vendor", title: "Charge", amount: "50.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01" } as const;
    const credit = { credit: { number: "CN-1", date: "2026-02-01", total: "20.00", currency: "EUR" }, settled: D("0") } as unknown as CreditPosition;
    const text = caseFileText(r, undefined, undefined, [credit]);
    expect(text).toContain("CN-1");
    expect(text).toContain(`Still outstanding: ${formatMoney("50.00", "EUR")}`);
    expect(caseFileText(r)).not.toContain("Credit notes");
  });
  it("queues a paid bill only while something on it is flagged, ahead of clean bills", () => {
    const s = createSeedState();
    const paid = s.invoices.find((i) => i.paymentStatus === "paid" && !i.isCredit && !i.voided)!;
    expect(triageQueue(s, "2026-12-01").some((i) => i.id === paid.id)).toBe(false);
    expect(triageQueue(s, "2026-12-01", new Set([paid.id]))[0].id).toBe(paid.id);
  });
});
