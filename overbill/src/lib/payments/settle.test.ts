import { describe, expect, it } from "vitest";
import type { Invoice } from "../types";
import { findSplitSettlements } from "./settle";

const bill = (id: string, total: string) => ({ id, number: id, vendorName: "Northwind Energy", currency: "EUR", total, date: "2026-10-01", isCredit: false, lineItems: [] }) as unknown as Invoice;
const tx = (line: number, amount: string, date = "2026-10-10") => ({ line, amount, date, description: "SEPA Northwind Energy" });

describe("bank payments that split or combine bills", () => {
  it("finds a bill paid in parts and a transfer covering two bills", () => {
    expect(findSplitSettlements([tx(2, "60.00"), tx(3, "40.00")], [bill("A", "100.00")]).map((s) => [s.kind, s.txs.length])).toEqual([["parts", 2]]);
    expect(findSplitSettlements([tx(2, "150.00")], [bill("A", "100.00"), bill("B", "50.00")]).map((s) => [s.kind, s.bills.map((b) => b.id).sort()])).toEqual([["combined", ["A", "B"]]]);
  });
  it("says nothing about plain payments, money paid before the bill, or two possible answers", () => {
    expect(findSplitSettlements([tx(2, "100.00")], [bill("A", "100.00")])).toEqual([]);
    expect(findSplitSettlements([tx(2, "60.00", "2026-09-01"), tx(3, "40.00", "2026-09-02")], [bill("A", "100.00")])).toEqual([]);
    expect(findSplitSettlements([tx(2, "30.00")], [bill("A", "10.00"), bill("B", "20.00"), bill("C", "15.00"), bill("D", "15.00")])).toEqual([]);
  });
});

describe("currencies with three decimals", () => {
  it("adds parts up to the last decimal", () => {
    const kwd = { ...bill("K", "100.005"), currency: "KWD" } as Invoice;
    expect(findSplitSettlements([tx(2, "60.002"), tx(3, "40.003")], [kwd])).toHaveLength(1);
    expect(findSplitSettlements([tx(2, "60.000"), tx(3, "40.000")], [kwd])).toEqual([]);
  });
});
