import { describe, expect, it } from "vitest";
import { analyzeCsv, datedText } from "./extraction/csv-map";

const xero = (d1: string, d2: string) => `ContactName,InvoiceNumber,InvoiceDate,DueDate,Description,Quantity,UnitAmount,Currency\nAcme,1,${d1},${d2},Work,1,10,EUR`;
const dates = (text: string) => analyzeCsv(text, {}).text.split("\n")[1];

describe("package CSV date order", () => {
  it("asks when nothing settles it, and reads the answer", () => {
    const a = analyzeCsv(xero("03/04/2026", "05/04/2026"), {});
    expect(a.status).toBe("confirm");
    expect(a.dates).toMatchObject({ layout: "Xero", example: "03/04/2026", usual: "dmy" });
    expect(datedText(a, a.map, a.dates!.columns, "mdy")).toContain("2026-03-04");
    expect(datedText(a, a.map, a.dates!.columns, "dmy")).toContain("2026-04-03");
  });
  it("does not ask when every date reads one way", () => expect(dates(xero("04/04/2026", "05/05/2026"))).toContain("2026-05-05"));
  it("follows the file when a date proves the other order", () => {
    const row = dates(xero("03/04/2026", "04/28/2026"));
    expect(row).toContain("2026-03-04");
    expect(row).toContain("2026-04-28");
  });
  it("leaves a file that shows both orders as written", () => expect(dates(xero("28/04/2026", "04/28/2026"))).toContain("28/04/2026"));
});
