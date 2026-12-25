import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { buildInvoice } from "./extraction/build";
import { parseText } from "./extraction/parsers";
import { lockableLines, lockKey, lockMatch } from "./price-lock";

const bill = (number: string, date: string, price: string, extra = "") => `Vendor: Lock Test Ltd\nInvoice #: ${number}\nInvoice date: ${date}\nCurrency: EUR\nTax rate: 0%\nRetainer ${extra} | 1 | ${price}\nSubtotal: ${price}\nTax: 0.00\nTotal: ${price}`;

describe("price lock", () => {
  it("takes period words off both ends only", () => {
    expect(lockMatch("Retainer March 2026")).toBe("Retainer");
    expect(lockMatch("Sim Only 12 GB")).toBe("Sim Only 12 GB");
    expect(lockKey("Server backup")).not.toBe(lockKey("Server"));
  });

  it("flags next month's higher price, and not a different item with a longer name", () => {
    let state = createSeedState();
    const add = (text: string) => { const { invoice, newVendor } = buildInvoice(parseText(text, "EUR"), state); state = { ...state, invoices: [...state.invoices, invoice], vendors: newVendor ? [...state.vendors, newVendor] : state.vendors }; return invoice; };
    const first = add(bill("L-1", "2026-10-01", "100.00", "October"));
    const [line] = lockableLines(first, auditAll(state)[first.id].findings, []);
    state = { ...state, contractRates: [...state.contractRates, { id: "cr-t", vendorId: first.vendorId, match: lockMatch(line.description), unitPrice: line.unitPrice, unit: "unit", currency: "EUR", validFrom: first.date, exact: true }] };
    const flagged = (id: string) => auditAll(state)[id].findings.some((f) => f.ruleId === "contract_rate");
    expect(flagged(add(bill("L-2", "2026-11-01", "120.00", "November")).id)).toBe(true);
    expect(flagged(add(bill("L-3", "2026-12-01", "500.00", "extra support")).id)).toBe(false);
  });
});
