import { describe, expect, it } from "vitest";
import { earlierRead } from "./bill-ops";
import { createSeedState } from "./data/seed";
import { modelName } from "./extraction/model-name";
import { parseStatement } from "./payments/match";
import { payTiming } from "./quant/pay-timing";
import { reconcile } from "./quant/reconcile";
import type { Invoice } from "./types";

const bill = (p: Partial<Invoice>): Invoice => ({ ...createSeedState().invoices[0], id: "a", vendorName: "Acme Labs", number: "INV-100", currency: "EUR", total: "50.00", paymentStatus: "unpaid", extraction: "text", isCredit: false, lineItems: [], createdAt: 1, ...p });
const tx = (amount: string, line: number, currency?: string) => ({ date: "2026-12-01", description: "ACME LABS INV-100", amount, line, currency });

describe("remaining review fixes", () => {
  it("adds up debits and ignores another currency", () => {
    expect(reconcile([tx("30.00", 2), tx("30.00", 3)], [bill({})])).toMatchObject([{ kind: "overdebit", amount: "10.00" }, { kind: "paid_but_open" }]);
    expect(reconcile([tx("50.00", 2, "USD")], [bill({})])).toEqual([]);
  });
  it("takes the newest earlier read", () => {
    expect(earlierRead(bill({ id: "c", createdAt: 3 }), [bill({ paidAmount: "20.00" }), bill({ id: "b", createdAt: 2, paidAmount: "40.00" })])?.id).toBe("b");
  });
  it("never schedules past the due date", () => {
    const line = { ...createSeedState().invoices[0].lineItems[0], description: "2% korting binnen 14 dagen" };
    expect(payTiming([bill({ date: "2026-10-01", dueDate: "2026-10-08", lineItems: [line] })], "2026-10-02")[0].payOn).toBe("2026-10-08");
  });
  it("refuses cloud models and empty names", () => {
    for (const n of ["gemma4:cloud", "gpt-oss:120b-cloud", ""]) expect(modelName(n)).toBeUndefined();
    expect(modelName("mistral:7b")).toBe("mistral:7b");
  });
  it("reads a positive Debit column chosen in a preset as money out", () => {
    const r = parseStatement("Date,Memo,Debit\n2026-10-01,Acme,12.00\n", { convention: "split-columns", columns: { date: "Date", description: "Memo", amount: "Debit" } });
    expect(r.txs.map((t) => t.amount)).toEqual(["12.00"]);
  });
});
