import { describe, expect, it } from "vitest";
import { camtToStatement, looksLikeCamt, looksLikeMt940, mt940ToStatement } from "./bank-formats";
import { convertFile } from "./convert";

const CAMT = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Acct><Ccy>EUR</Ccy></Acct>
<Ntry><NtryRef>N1</NtryRef><Amt Ccy="EUR">166.98</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-11-03</Dt></BookgDt>
<NtryDtls><TxDtls><Refs><EndToEndId>E2E-1</EndToEndId></Refs><RltdPties><Cdtr><Nm>Northwind Hosting</Nm></Cdtr></RltdPties><RmtInf><Ustrd>Invoice NW-47</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">25.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-11-10</Dt></BookgDt><AddtlNtryInf>Refund &amp; credit</AddtlNtryInf></Ntry>
<Ntry><Amt Ccy="EUR">9.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-13-45</Dt></BookgDt></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

const MT = `{1:F01BANKXXXX0000000000}{2:I940BANKYYYY}{4:
:20:STMT1
:25:NL00BANK0123456789
:60F:C261101EUR1000,00
:61:2611031103D166,98NTRFNW-47//BANKREF1
Northwind
:86:?20Invoice NW-47?21Northwind Hosting
:61:2611101110C25,00NTRFNONREF
:86:Refund from vendor
:61:2611110000D9,50NMSCREF9
:62F:C261130EUR848,52
-}`;

describe("camt (ISO 20022) statements", () => {
  it("reads debits and credits with party, text and currency", () => {
    expect(looksLikeCamt(CAMT)).toBe(true);
    const s = camtToStatement(CAMT);
    expect(s.rows).toBe(2);
    expect(s.currency).toBe("EUR");
    const lines = s.csv.split("\n");
    expect(lines[1]).toBe("2026-11-03,Northwind Hosting Invoice NW-47,166.98,,N1,EUR");
    expect(lines[2]).toBe("2026-11-10,Refund & credit,,25.00,,EUR");
    expect(s.notes.join(" ")).toMatch(/1 transaction was left out/);
  });
  it("refuses a file that is not a camt statement", () => { expect(() => camtToStatement("<Invoice/>")).toThrow(/not an ISO 20022/); });
});

describe("MT940 statements", () => {
  it("reads signs, comma decimals and the :86: text", () => {
    expect(looksLikeMt940(MT)).toBe(true);
    const s = mt940ToStatement(MT);
    expect(s.rows).toBe(3);
    expect(s.currency).toBe("EUR");
    const lines = s.csv.split("\n");
    expect(lines[1]).toBe("2026-11-03,Invoice NW-47 Northwind Hosting,166.98,,NW-47,EUR");
    expect(lines[2]).toBe("2026-11-10,Refund from vendor,,25.00,,EUR");
  });
  it("refuses other text", () => { expect(() => mt940ToStatement("hello")).toThrow(/not an MT940/); });
});

describe("intake routing", () => {
  it("sends a camt .xml and an .sta file to the statements, and leaves an e-invoice alone", async () => {
    const f = (n: string, t: string) => new File([t], n);
    const a = await convertFile(f("acct.xml", CAMT));
    expect(a.statements).toHaveLength(1);
    const b = await convertFile(f("acct.sta", MT));
    expect(b.statements).toHaveLength(1);
    const c = await convertFile(f("inv.xml", "<Invoice xmlns='urn:oasis:names:specification:ubl:schema:xsd:Invoice-2'><ID>1</ID></Invoice>"));
    expect(c.statements).toHaveLength(0);
    expect(c.files).toHaveLength(1);
  });
});
