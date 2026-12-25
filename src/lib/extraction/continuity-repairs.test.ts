import { describe, expect, it } from "vitest";
import { withCarried } from "../import-dupes";
import { balanceForwardChecks, insurerDeltaChecks } from "../recon/continuity";
import type { Invoice } from "../types";
import { bindColumns } from "./column-bind";
import type { OcrWord } from "./ocr-layout";
import { applyArithmeticRepair } from "./ocr-arithmetic";
import { parseText } from "./parsers";
import { pdfLinesToText } from "./pdf-layout";
import { repairCandidates, type RepairInput } from "./repairs";

const w = (text: string, x0: number, y: number): OcrWord => ({ text, x0, x1: x0 + text.length * 10, y0: y, y1: y + 10 });
/** Right-aligned, as figures are printed. */
const r = (text: string, x1: number, y: number): OcrWord => w(text, x1 - text.length * 10, y);

describe("column bands and wrapped names", () => {
  it("finds the columns without a heading row and stops at the subtotal", () => {
    const b = bindColumns([
      w("Dedicated", 0, 0), w("server", 100, 0), r("1", 320, 0), r("149.00", 420, 0), r("149.00", 520, 0),
      w("Backup", 0, 30), w("add-on", 80, 30), r("2", 320, 30), r("5.00", 420, 30), r("10.00", 520, 30),
      w("Subtotal", 0, 60), r("159.00", 520, 60),
    ])!;
    expect(b.lines.map((l) => [l.description, l.quantity, l.unitPrice, l.total])).toEqual([["Dedicated server", "1", "149.00", "149.00"], ["Backup add-on", "2", "5.00", "10.00"]]);
  });
  it("gives a wrapped name to the row it sits next to, not the one above", () => {
    const b = bindColumns([
      w("Description", 0, 0), w("Qty", 290, 0), w("Price", 370, 0), w("Amount", 460, 0),
      w("Hosting", 0, 30), r("1", 320, 30), r("10.00", 420, 30), r("10.00", 520, 30),
      w("Managed", 0, 58), w("database", 90, 58),
      w("premium", 0, 70), w("tier", 90, 70), r("1", 320, 70), r("20.00", 420, 70), r("20.00", 520, 70),
    ])!;
    expect(b.lines.map((l) => l.description)).toEqual(["Hosting", "Managed database premium tier"]);
  });
});

const bill = (over: Partial<RepairInput>): RepairInput => ({ currency: "EUR", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "0.00", lines: [], ...over });
const line = (description: string, total: string, quantity = "1", unitPrice = total) => ({ description, quantity, unitPrice, total });

describe("repair candidates", () => {
  it("ranks a look-alike digit that the line's own price confirms first", () => {
    const input = bill({ lines: [line("Seats", "16.00", "2", "7.50")], total: "15.00" });
    const before = JSON.stringify(input);
    expect(repairCandidates(input)[0]).toMatchObject({ kind: "ocr_lookalike", line: 1, to: "15.00", score: 0.95 });
    expect(JSON.stringify(input)).toBe(before);
  });
  it("offers a sign flip only for a credit or adjustment", () => {
    expect(repairCandidates(bill({ lines: [line("Hosting", "100.00"), line("Goodwill credit", "20.00")], total: "80.00" }))[0]).toMatchObject({ kind: "sign_flip", line: 2, to: "-20.00" });
    expect(repairCandidates(bill({ lines: [line("Hosting", "100.00"), line("Setup", "20.00")], total: "80.00" })).some((c) => c.kind === "sign_flip")).toBe(false);
  });
  it("sees an unread tax, and leaves prices that include their tax alone", () => {
    expect(repairCandidates(bill({ lines: [line("Hosting", "100.00")], taxRate: "21", total: "121.00" }))[0]).toMatchObject({ kind: "tax_mode", to: "21.00" });
    expect(repairCandidates(bill({ lines: [line("Hosting", "121.00")], taxAmount: "21.00", total: "121.00" }))).toEqual([]);
  });
  it("says nothing about a bill that already adds up", () => expect(repairCandidates(bill({ lines: [line("A", "1.00")], total: "1.00" }))).toEqual([]));
  it("reaches the review notes without changing the figures", () => {
    const read = parseText("Acme\nSeats 2 x 7.50 = 16.00\nTotal Due: 15.00", "EUR");
    expect(read.total).toBe("15.00");
    expect(read.lines[0].total).toBe("16.00");
    expect(read.notes!.join(" ")).toContain("possible fix 1 of");
  });
});

const inv = (id: string, date: string, total: string, over: Partial<Invoice> = {}): Invoice => ({ id, vendorId: "v", vendorName: "Acme", number: id, date, dueDate: date, currency: "EUR", lineItems: [], subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, paymentStatus: "unpaid", source: "upload", createdAt: 1, ...over });

describe("continuity with saved history", () => {
  it("keeps the printed earlier balance and payments", () => {
    expect(parseText("Acme\nPrevious balance 80.00\nPayment received -30.00\nHosting 40.00\nTotal Due: 90.00", "EUR")).toMatchObject({ priorBalance: "80.00", priorPayments: "30.00" });
  });
  it("accepts a balance that follows and questions one that does not", () => {
    expect(balanceForwardChecks([inv("a", "2026-10-01", "80.00"), inv("b", "2026-11-01", "40.00", { priorBalance: "80.00" })])).toEqual([]);
    expect(balanceForwardChecks([inv("a", "2026-10-01", "80.00"), inv("b", "2026-11-01", "40.00", { priorBalance: "95.00" })])).toMatchObject([{ kind: "balance_gap", amount: "0.00" }]);
    expect(balanceForwardChecks([inv("a", "2026-10-01", "80.00", { paymentStatus: "paid" }), inv("b", "2026-11-01", "40.00", { priorBalance: "80.00" })])).toMatchObject([{ severity: "high" }]);
  });
  it("does not question a balance paid after the next bill was printed", () => {
    expect(balanceForwardChecks([inv("a", "2026-10-01", "80.00", { paymentStatus: "paid", paidOn: "2026-11-05" }), inv("b", "2026-11-01", "40.00", { priorBalance: "80.00" })])).toEqual([]);
  });
  it("compares bill by bill when the statement's rows carry the bill number", () => {
    const invoices = [inv("A-1", "2026-10-01", "80.00"), inv("A-2", "2026-10-02", "10.00")];
    const st = [{ id: "s", vendorId: "v", label: "Oct", currency: "EUR", lines: [{ id: "1", date: "2026-10-01", ref: "A-1", description: "Visit", amount: "80.00", kind: "charge" as const }, { id: "2", date: "2026-10-09", ref: "A-1", description: "Insurer", amount: "20.00", kind: "payment" as const }] }];
    const found = insurerDeltaChecks({ invoices, medicalBills: { "A-1": { patientResponsibility: "50.00", deadlines: [] } } }, st);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "insurer_delta", invoiceId: "A-1" });
  });
  it("fills the earlier balance on a saved bill once, never over an existing one", () => {
    expect(withCarried(inv("a", "2026-10-01", "1.00"), { priorBalance: "5.00" }).priorBalance).toBe("5.00");
    expect(withCarried(inv("a", "2026-10-01", "1.00", { priorBalance: "7.00" }), { priorBalance: "5.00" }).priorBalance).toBe("7.00");
  });
  it("reads the line total, not the unit price, from a table row", () => {
    expect(parseText("Acme\nPrevious balance | 2 | 10.00 | 20.00\nHosting | 1 | 40.00 | 40.00\nTotal: 60.00", "EUR").priorBalance).toBe("20.00");
  });
  it("notices a credit balance that was not carried over", () => {
    expect(balanceForwardChecks([inv("a", "2026-10-01", "20.00", { priorBalance: "-50.00" }), inv("b", "2026-11-01", "40.00")])).toMatchObject([{ kind: "unapplied_credit" }]);
  });
  it("compares a provider statement with the insurer's figures, only when none is missing", () => {
    const invoices = [inv("a", "2026-10-01", "80.00")];
    const st = [{ id: "s", vendorId: "v", label: "Oct", currency: "EUR", closing: "80.00", lines: [] }];
    const med = { a: { patientResponsibility: "50.00", deadlines: [] } };
    expect(insurerDeltaChecks({ invoices, medicalBills: med }, st)).toMatchObject([{ kind: "insurer_delta" }]);
    expect(insurerDeltaChecks({ invoices: [...invoices, inv("b", "2026-10-02", "10.00")], medicalBills: med }, st)).toEqual([]);
  });
});

describe("figures the reader may not change on its own", () => {
  const read = (rows: string) => applyArithmeticRepair(parseText(pdfLinesToText(["Northgate", ...rows.split("\n")]), "EUR", "ocr"));
  it("keeps quantity and price when the line is written with an equals sign", () => {
    expect(pdfLinesToText(["Seats 2 x 7.50 = 15.00"])).toContain("Seats | 2 | 7.50 | 15.00");
  });
  it("fixes the line its own price proves wrong, not the stated total", () => {
    const e = read("Seats 2 x 7.50 = 16.00\nTotal due EUR 15.00");
    expect(e.total).toBe("15.00");
    expect(e.lines[0].total).toBe("15.00");
    expect(e.notes!.join(" ")).not.toContain("Nothing was changed");
  });
  it("never rewrites a total no subtotal backs", () => {
    expect(read("Dedicated server 149.00\nBackup add-on 9.99\nTotal due EUR 153.99").total).toBe("153.99");
  });
});
