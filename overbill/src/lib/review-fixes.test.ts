import { describe, expect, it } from "vitest";
import { camtToStatement, mt940ToStatement } from "./ingest/bank-formats";
import { analyzeCsv } from "./extraction/csv-map";
import { looksLikeStatement, delimitedRows } from "./extraction/csv-infer";
import { sharePct } from "./format";

describe("statement imports", () => {
  it("keeps each MT940 account's currency and reads F and S transaction types", () => {
    const s = mt940ToStatement(":20:A\n:60F:C261101EUR0,00\n:61:2611031103D1,00FTRFA\n:20:B\n:60F:C261101USD0,00\n:61:2611041104C2,00STRFB\n");
    expect(s.rows).toBe(2);
    expect(s.csv.split("\n")[1]).toMatch(/,EUR$/);
    expect(s.csv.split("\n")[2]).toMatch(/,USD$/);
    expect(s.currency).toBeUndefined();
  });
  it("keeps the direction a CAMT reversal states", () => {
    const s = camtToStatement('<BkToCstmrStmt><Stmt><Ntry><Amt Ccy="EUR">5.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><RvslInd>true</RvslInd><BookgDt><Dt>2026-11-03</Dt></BookgDt></Ntry></Stmt></BkToCstmrStmt>');
    expect(s.csv.split("\n")[1]).toBe("2026-11-03,Transaction,,5.00,,EUR");
  });
  it("recognises a Japanese statement", () => {
    expect(looksLikeStatement(delimitedRows("日付,出金,摘要\n2026-05-01,100,家賃"))).toBe(true);
  });
});

describe("package layouts", () => {
  const file = "Bill No.,Supplier,Line Description,Line Amount,Tax,Invoice Total\n1,Acme,Hosting,100,21,121\n";
  it("keeps tax and total columns", () => {
    const [head, row] = analyzeCsv(file, {}).text.split("\n");
    expect(head).toContain("tax");
    expect(head).toContain("invoice_total");
    expect(row).toContain("121");
  });
  it("lets a saved column choice win", () => {
    const sig = analyzeCsv(file, {}).signature;
    expect(analyzeCsv(file, { [sig]: { description: "line_description", line_total: "invoice_total" } }).basis).toBe("remembered");
  });
});

describe("small shares", () => {
  it("never reads as 0% when something is there", () => {
    expect([sharePct(0), sharePct(0.004), sharePct(0.5)]).toEqual(["0%", "<1%", "50%"]);
  });
});
