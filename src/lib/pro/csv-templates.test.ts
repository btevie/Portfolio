import { describe, expect, it } from "vitest";
import { applyTemplate, deleteTemplate, findTemplate, guessColumns, loadTemplates, parseAmount, parseDate, readCsv, saveTemplate, type CsvTemplate } from "./csv-templates";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const T = (over: Partial<CsvTemplate> = {}): CsvTemplate => ({ id: "t1", name: "ING", scope: { kind: "source", key: "ING" }, columns: { date: "Boekdatum", amount: "Bedrag", reference: "Omschrijving", vendor: "Naam" }, dateFormat: "dmy", decimal: ",", currency: "EUR", createdAt: "2026-12-01", ...over });

describe("parsing", () => {
  it("dates in the stated order, real dates only", () => {
    expect(parseDate("03/04/2026", "dmy")).toBe("2026-04-03");
    expect(parseDate("03/04/2026", "mdy")).toBe("2026-03-04");
    expect(parseDate("2026-04-03 12:30", "ymd")).toBe("2026-04-03");
    expect(parseDate("31/02/2026", "dmy")).toBeNull();
    expect(parseDate("soon", "dmy")).toBeNull();
    expect(parseDate("3.4.26", "dmy")).toBe("2026-04-03");
  });
  it("amounts with either decimal mark, signs and brackets", () => {
    expect(parseAmount("1.234,56", ",")).toBe("1234.56");
    expect(parseAmount("1,234.56", ".")).toBe("1234.56");
    expect(parseAmount("(12.50)", ".")).toBe("-12.50");
    expect(parseAmount("12,50-", ",")).toBe("-12.50");
    expect(parseAmount("€ 9,99", ",")).toBe("9.99");
    expect(parseAmount("abc", ".")).toBeNull();
    expect(parseAmount("1,2,3", ".")).toBe("123");
    expect(parseAmount("", ".")).toBeNull();
  });
});

describe("applying a template", () => {
  const csv = "Boekdatum;Bedrag;Naam;Omschrijving\n03-04-2026;-1.234,56;Acme BV;Factuur 77\n04-04-2026;12,05;Zeta;Refund\n31-02-2026;1,00;X;bad date\n05-04-2026;x;Y;bad amount";
  it("gives exact signed minor units and reports bad rows by number", () => {
    const r = applyTemplate(readCsv(csv), T());
    if ("error" in r) throw new Error(r.error);
    expect(r.txns.map((t) => [t.date, t.amountMinor, t.amount, t.vendor, t.reference, t.currency])).toEqual([["2026-04-03", "-123456", "-1234.56", "Acme BV", "Factuur 77", "EUR"], ["2026-04-04", "1205", "12.05", "Zeta", "Refund", "EUR"]]);
    expect(r.errors.map((e) => e.row)).toEqual([4, 5]);
  });
  it("uses the currency column when there is one, and whole-unit currencies", () => {
    const r = applyTemplate(readCsv("d,a,c\n2026-01-02,1000,JPY\n2026-01-03,5.5,usd"), T({ columns: { date: "d", amount: "a", currency: "c" }, dateFormat: "ymd", decimal: "." }));
    if ("error" in r) throw new Error();
    expect(r.txns.map((t) => [t.currency, t.amountMinor])).toEqual([["JPY", "1000"], ["USD", "550"]]);
  });
  it("can flip the sign, and refuses a file missing the mapped columns", () => {
    const r = applyTemplate(readCsv("d,a\n2026-01-02,10.00"), T({ columns: { date: "d", amount: "a" }, dateFormat: "ymd", decimal: ".", invert: true }));
    expect("txns" in r && r.txns[0].amountMinor).toBe("-1000");
    expect(applyTemplate(readCsv("x,y\n1,2"), T())).toMatchObject({ error: expect.stringMatching(/no column/) });
  });
});

describe("saved templates", () => {
  it("saves, finds by source or vendor, and deletes", () => {
    const s = mem();
    saveTemplate(T(), s);
    saveTemplate(T({ id: "t2", name: "Acme export", scope: { kind: "vendor", key: "Acme BV" }, columns: { date: "Boekdatum", amount: "Bedrag" } }), s);
    expect(loadTemplates(s)).toHaveLength(2);
    const heads = ["Boekdatum", "Bedrag", "Naam", "Omschrijving"];
    expect(findTemplate(loadTemplates(s), heads, { vendor: "acme bv" })?.id).toBe("t2");
    expect(findTemplate(loadTemplates(s), heads, { source: "ing" })?.id).toBe("t1");
    expect(findTemplate(loadTemplates(s), heads, { source: "rabo" })).toBeNull();
    expect(findTemplate(loadTemplates(s), ["Date", "Amount"], { source: "ing" })).toBeNull();
    expect(deleteTemplate("t1", s).map((t) => t.id)).toEqual(["t2"]);
  });
  it("saving again under the same name replaces instead of piling up", () => {
    const s = mem();
    saveTemplate(T({ id: "a" }), s); saveTemplate(T({ id: "b" }), s);
    expect(loadTemplates(s)).toHaveLength(1);
  });
  it("ignores damaged storage", () => {
    expect(loadTemplates({ getItem: () => "{nope" })).toEqual([]);
    expect(loadTemplates({ getItem: () => JSON.stringify([{ id: 1 }, T()]) })).toHaveLength(1);
  });
  it("guesses columns from common header names", () => {
    expect(guessColumns(["Booking Date", "Amount", "Payee", "Reference", "Currency"])).toEqual({ date: "Booking Date", amount: "Amount", vendor: "Payee", reference: "Reference", currency: "Currency" });
  });
});

import { normalizeWithTemplate, toStatementCsv } from "./csv-templates";
describe("statement normalisation", () => {
  it("rewrites a matching file in the fixed layout, and leaves other files alone", () => {
    const csv = "Boekdatum;Bedrag;Naam;Omschrijving\n03-04-2026;-1.234,56;Acme BV;Factuur 77\n31-02-2026;1,00;X;bad";
    const r = normalizeWithTemplate(csv, [T()]);
    expect(r?.csv).toBe("Date,Description,Amount,Currency\n2026-04-03,Acme BV · Factuur 77,-1234.56,EUR");
    expect(r?.skipped).toBe(1);
    expect(normalizeWithTemplate("a,b\n1,2", [T()])).toBeNull();
    expect(toStatementCsv([{ date: "2026-01-01", amountMinor: "1", amount: "0.01", currency: "EUR", reference: 'say "hi", ok', vendor: "" }])).toContain('"say ""hi"", ok"');
  });
});

describe("coderabbit review fixes", () => {
  it("refuses exponent notation instead of reading 1e3 as 13", () => {
    expect(parseAmount("1e3", ".")).toBeNull();
    expect(parseAmount("EUR 1.234,56", ",")).toBe("1234.56");
    expect(parseAmount("$12.50", ".")).toBe("12.50");
  });
  it("drops damaged saved templates", () => {
    const m = mem();
    m.setItem("overbill:csv-templates", JSON.stringify([T(), { ...T({ id: "t2" }), createdAt: undefined }, { ...T({ id: "t3" }), currency: 5 }, { ...T({ id: "t4" }), invert: "false" }]));
    expect(loadTemplates(m).map((t) => t.id)).toEqual(["t1"]);
  });
  it("picks none when two layouts fit and nothing says which bank this is", () => {
    const a = T({ id: "a" }), b = T({ id: "b", scope: { kind: "source", key: "Other" }, dateFormat: "mdy", decimal: "." });
    expect(findTemplate([a, b], ["Boekdatum", "Bedrag", "Omschrijving", "Naam"])).toBeNull();
    expect(findTemplate([a, b], ["Boekdatum", "Bedrag", "Omschrijving", "Naam"], { source: "ING" })?.id).toBe("a");
  });
});
