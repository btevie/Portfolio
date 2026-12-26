import { describe, expect, it } from "vitest";
import { checkDental, codeOf, dutchQuestion, isDental, parseTariffs } from "./tariffs";

// Made-up codes and prices: nothing here is an official figure.
const table = parseTariffs("year;code;max;description\n2026;Z001;10,00;Test a\n2026;Z002;1.234,50;Test b\n2025;Z001;9,00;Old");
const tariffs = "tariffs" in table ? table.tariffs : [];

describe("dental price check", () => {
  it("reads a table and rejects a broken one whole", () => {
    expect(tariffs.map((t) => t.maxCents)).toEqual([1000, 123450, 900]);
    expect(parseTariffs("year;code;max\n2026;Z001;10\n2026;Z001;11")).toHaveProperty("error");
    expect(parseTariffs("year;code;max\n2026;oops;10")).toHaveProperty("error");
    expect(parseTariffs("code,price\nZ001,10")).toHaveProperty("error");
    expect(parseTariffs('year,code,max,description\n2026,Z003,"12,50","a, b"')).toMatchObject({ tariffs: [{ maxCents: 1250, description: "a, b" }] });
  });
  it("uses the bill's year and only speaks for a known code", () => {
    const lines = [{ description: "Z001 Controle", unitPrice: "10.50" }, { description: "Z001 Controle", unitPrice: "10.00" }, { description: "Z999 Iets", unitPrice: "1.00" }, { description: "Controle", unitPrice: "1.00" }];
    expect(checkDental(lines, 2026, tariffs).map((r) => r.status)).toEqual(["above", "within", "unknown-code", "no-code"]);
    expect(checkDental(lines, 2024, tariffs).map((r) => r.status)[0]).toBe("unknown-code");
    const text = dutchQuestion({ number: "7", date: "2026-11-04" }, lines, checkDental(lines, 2026, tariffs), 2026)!;
    expect(text).toContain("berekend € 10,50");
    expect(text).toContain("prestatiecode");
  });
  it("finds codes and dental bills", () => {
    expect([codeOf("c002 Periodiek"), codeOf("Controle C002"), codeOf("A4 papier")]).toEqual(["C002", undefined, undefined]);
    expect(isDental("Tandartspraktijk De Linde", [])).toBe(true);
    expect(isDental("KPN", ["internet"])).toBe(false);
  });
});
