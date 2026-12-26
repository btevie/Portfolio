import { describe, expect, it } from "vitest";
import { asciiDigits, rolesOf } from "./statement-lexicon";
import { parseStatement, toAmount } from "./match";
import { looksLikeStatement } from "../extraction/csv-infer";

const cases: [string, string][] = [
  ["French", "Date;Libellé;Débit;Crédit\n03/11/2026;PRLV NORTHWIND;166,98;\n10/11/2026;VIREMENT;;25,00"],
  ["Italian", "Data;Descrizione;Dare;Avere\n03/11/2026;ADDEBITO NORTHWIND;166,98;"],
  ["Spanish", "Fecha;Concepto;Cargo;Abono\n03/11/2026;RECIBO NORTHWIND;166,98;"],
  ["Portuguese", "Data;Descrição;Débito;Crédito\n03/11/2026;DEB NORTHWIND;166,98;"],
  ["Polish", "Data;Opis;Obciążenia;Uznania\n03.11.2026;NORTHWIND;166,98;"],
  ["Swedish", "Datum;Text;Belopp\n2026-11-03;NORTHWIND;-166,98\n2026-11-10;INSÄTTNING;25,00"],
  ["Turkish", "Tarih;Açıklama;Borç;Alacak\n03.11.2026;NORTHWIND;166,98;"],
  ["Indonesian", "Tanggal;Keterangan;Debet;Kredit\n03/11/2026;NORTHWIND;166.98;"],
  ["Vietnamese", "Ngày;Diễn giải;Ghi nợ;Ghi có\n03/11/2026;NORTHWIND;166.98;"],
  ["Thai (Buddhist year, Thai digits)", "วันที่,รายการ,ถอน,ฝาก\n๐๓/๑๑/๒๕๖๙,NORTHWIND,๑๖๖.๙๘,"],
  ["Burmese", "ရက်စွဲ,အသေးစိတ်,ငွေထုတ်,ငွေသွင်း\n03/11/2026,NORTHWIND,166.98,"],
  ["Japanese", "日付,摘要,出金,入金\n2026年11月3日,NORTHWIND,166.98,"],
  ["Chinese", "交易日期,交易说明,支出,收入\n2026-11-03,NORTHWIND,166.98,"],
  ["Korean", "거래일,적요,출금,입금\n2026.11.03,NORTHWIND,166.98,"],
  ["Hindi", "दिनांक,विवरण,डेबिट,क्रेडिट\n03/11/2026,NORTHWIND,166.98,"],
  ["Arabic", "التاريخ,البيان,مدين,دائن\n03/11/2026,NORTHWIND,166.98,"],
  ["Russian", "Дата;Описание;Расход;Приход\n03.11.2026;NORTHWIND;166,98;"],
  ["Greek", "Ημερομηνία;Περιγραφή;Χρέωση;Πίστωση\n03/11/2026;NORTHWIND;166,98;"],
];

describe("statement columns in many languages", () => {
  for (const [name, csv] of cases) {
    it(`reads a ${name} statement`, () => {
      const p = parseStatement(csv, { convention: "negative-out" });
      expect(p.error).toBeUndefined();
      const all = [...p.txs, ...p.incoming];
      expect(all.length).toBeGreaterThan(0);
      expect(p.txs[0]?.description).toContain("NORTHWIND");
      expect(p.txs[0]?.amount).toBe("166.98");
      expect(p.txs[0]?.date).toMatch(/^2026-11-03$/);
      expect(looksLikeStatement(csv.split("\n").map((l) => l.split(/[;,]/)))).toBe(true);
    });
  }
});

describe("numbers and headers", () => {
  it("reads digits of other scripts and apostrophe grouping", () => {
    expect(asciiDigits("๑๖๖.๙๘ ١٢٣ ၁၂၃ １２３")).toBe("166.98 123 123 123");
    expect(toAmount("1'234.50")).toBe("1234.50");
    expect(toAmount("₹ 1,23,456.78")).toBe("123456.78");
    expect(toAmount("1.234,56 Kč")).toBe("1234.56");
  });
  it("tells words from look-alikes", () => {
    expect(rolesOf("af")).toContain("out");
    expect(rolesOf("after")).toEqual([]);
    expect(rolesOf("Name")).toContain("desc");
  });
});
