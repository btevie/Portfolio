import { describe, expect, it } from "vitest";
import { journalCsv, journalRows, quickbooksBillsCsv, xeroBillsCsv, exportable } from "./accounting-export";
import { bill, line, stateWith } from "./fixtures";

const b1 = bill({ id: "b1", number: "A-1", vendorName: "Acme BV", date: "2026-11-03", dueDate: "2026-12-03", taxRate: "21", subtotal: "250.00", taxAmount: "52.50", total: "302.50",
  lineItems: [line("Consulting", "5", "40.00", "200.00", { id: "a", taxRate: "21" }), line("Travel", "1", "50.00", "50.00", { id: "b", taxRate: "21" })] });
const st = (inv = [b1], coding?: Record<string, { bucket: string; by: "manual"; at: string }>) => stateWith(inv, coding ? { ap: { coding } } : {});
const sum = (rows: { debit: string; credit: string }[], k: "debit" | "credit") => rows.reduce((a, r) => a + Math.round(Number(r[k] || 0) * 100), 0);

describe("journal", () => {
  it("debits expenses and tax, credits payable, and balances exactly", () => {
    const { rows, unbalancedBy } = journalRows(st());
    expect(rows.map((r) => [r.account, r.debit, r.credit])).toEqual([["Uncategorised expenses", "200.00", ""], ["Uncategorised expenses", "50.00", ""], ["Input tax", "52.50", ""], ["Accounts payable", "", "302.50"]]);
    expect(sum(rows, "debit")).toBe(sum(rows, "credit"));
    expect(unbalancedBy).toEqual([]);
  });
  it("uses the account the person coded, and a custom map", () => {
    const { rows } = journalRows(st([b1], { b1: { bucket: "Consulting", by: "manual", at: "2026-11-04" } }), { accounts: { Consulting: "6200 Consulting" }, payableAccount: "2000 AP" });
    expect(rows[0].account).toBe("6200 Consulting");
    expect(rows.at(-1)!.account).toBe("2000 AP");
  });
  it("a credit note posts the other way and still balances", () => {
    const cn = { ...b1, id: "c1", number: "CN-1", isCredit: true };
    const { rows } = journalRows(st([cn]));
    expect(rows.at(-1)).toMatchObject({ account: "Accounts payable", debit: "302.50", credit: "" });
    expect(rows[0]).toMatchObject({ credit: "200.00", debit: "" });
    expect(sum(rows, "debit")).toBe(sum(rows, "credit"));
  });
  it("lines that do not add up get a labelled difference row instead of an unbalanced entry", () => {
    const off = { ...b1, id: "b2", total: "303.00" };
    const j = journalRows(st([off]));
    expect(j.unbalancedBy).toEqual([{ invoiceId: "b2", number: "A-1", currency: "EUR", amount: "0.50" }]);
    expect(j.rows.some((r) => r.account === "Rounding and differences" && r.debit === "0.50")).toBe(true);
    expect(sum(j.rows, "debit")).toBe(sum(j.rows, "credit"));
  });
  it("spreads a discount over the lines to the cent and takes tax out of inclusive prices", () => {
    const disc = bill({ id: "d", number: "D-1", discounts: "10.00", subtotal: "300.00", taxAmount: "60.90", total: "350.90", taxRate: "21", lineItems: [line("A", "1", "100.00", "100.00", { id: "a" }), line("B", "1", "100.00", "100.00", { id: "b" }), line("C", "1", "100.00", "100.00", { id: "c" })] });
    const { rows, unbalancedBy } = journalRows(st([disc]));
    expect(rows.slice(0, 3).map((r) => r.debit)).toEqual(["96.66", "96.67", "96.67"].map((x, i) => (i === 0 ? "96.66" : x)).map((x, i) => (i === 0 ? "96.66" : x)));
    expect(unbalancedBy).toEqual([]);
    expect(sum(rows, "debit")).toBe(sum(rows, "credit"));
    const inc = bill({ id: "i", number: "I-1", taxAmount: "21.00", total: "121.00", subtotal: "121.00", taxRate: "21", lineItems: [line("Gross", "1", "121.00", "121.00", { id: "a" })] });
    const r = journalRows(st([inc])).rows;
    expect(r.map((x) => [x.account, x.debit, x.credit])).toEqual([["Uncategorised expenses", "100.00", ""], ["Input tax", "21.00", ""], ["Accounts payable", "", "121.00"]]);
  });
  it("whole-unit currencies", () => {
    const j = bill({ id: "j", currency: "JPY", number: "J", taxAmount: "100", total: "1100", subtotal: "1000", taxRate: "10", lineItems: [line("x", "1", "1000", "1000", { id: "a" })] });
    expect(journalRows(st([j])).rows.map((r) => r.debit || r.credit)).toEqual(["1000", "100", "1100"]);
  });
  it("leaves out sample, voided and badly dated bills, and filters by month", () => {
    const set = [b1, { ...b1, id: "s", source: "demo" as const }, { ...b1, id: "v", voided: { on: "2026-11-05" } }, { ...b1, id: "x", date: "soon" }, { ...b1, id: "o", date: "2026-10-03" }];
    expect(exportable(st(set)).map((i) => i.id).sort()).toEqual(["b1", "o"]);
    expect(exportable(st(set), "2026-11").map((i) => i.id)).toEqual(["b1"]);
  });
  it("csv output neutralises formulas in vendor names", () => {
    const evil = { ...b1, vendorName: "=cmd|' /C calc'!A0" };
    expect(journalCsv(st([evil])).csv).toContain("'=cmd");
  });
});

describe("Xero and QuickBooks files", () => {
  it("Xero: one row per line, vendor dates dd/mm/yyyy, account and tax type", () => {
    const r = xeroBillsCsv(st([b1], { b1: { bucket: "Consulting", by: "manual", at: "x" } }), { accounts: { Consulting: "400" }, taxTypes: { "21": "21% (VAT on Expenses)" } });
    const [head, ...rows] = r.csv.split("\n");
    expect(head).toContain("*ContactName");
    expect(rows).toEqual(['Acme BV,A-1,,03/11/2026,03/12/2026,Consulting,5,40.00,400,21% (VAT on Expenses),42.00,EUR', 'Acme BV,A-1,,03/11/2026,03/12/2026,Travel,1,50.00,400,21% (VAT on Expenses),10.50,EUR']);
    expect(r).toMatchObject({ bills: 1, rows: 2 });
  });
  it("Xero: a difference becomes its own line; a credit note has negative quantities", () => {
    const rows = xeroBillsCsv(st([{ ...b1, total: "303.00" }])).csv.split("\n");
    expect(rows.at(-1)).toContain("Difference between the lines and the stated total,1,0.50,Rounding and differences");
    expect(xeroBillsCsv(st([{ ...b1, isCredit: true }])).csv).toContain(",-5,40.00,");
  });
  it("QuickBooks: signed amounts, mm/dd/yyyy, tax per line", () => {
    const rows = quickbooksBillsCsv(st()).csv.split("\n");
    expect(rows[1]).toBe("A-1,Acme BV,11/03/2026,12/03/2026,,Uncategorised expenses,Consulting,200.00,21% tax,42.00,EUR");
    const cn = quickbooksBillsCsv(st([{ ...b1, isCredit: true }])).csv.split("\n");
    expect(cn[1]).toContain(",-200.00,21% tax,-42.00,");
  });
  it("an empty set gives just the header", () => { expect(xeroBillsCsv(st([])).csv.split("\n")).toHaveLength(1); });
});

describe("coderabbit review fixes", () => {
  it("puts tax on the taxed line, whichever order the lines come in", () => {
    const mk = (a: string, b: string) => bill({ id: "m", number: "M-1", date: "2026-11-03", subtotal: "200.00", taxAmount: "21.00", total: "221.00", lineItems: [line("A", "1", "100.00", "100.00", { id: "a", taxRate: a }), line("B", "1", "100.00", "100.00", { id: "b", taxRate: b })] });
    expect(journalRows(st([mk("21", "0")])).rows.map((r) => r.debit)).toEqual(["100.00", "100.00", "21.00", ""]);
    const q = quickbooksBillsCsv(st([mk("0", "21")])).csv.split("\n");
    expect(q[1]).toContain(",0.00,"); expect(q[2]).toContain(",21.00,");
  });
  it("writes quantities and prices that reproduce a discounted net in Xero", () => {
    const d = bill({ id: "d", number: "D-1", date: "2026-11-03", subtotal: "300.00", discounts: "10.00", taxAmount: "60.90", total: "350.90", taxRate: "21", lineItems: [line("Work", "3", "100.00", "300.00", { id: "a", taxRate: "21" })] });
    const row = xeroBillsCsv(st([d])).csv.split("\n")[1];
    expect(row).toContain(",1,290.00,");
  });
});
