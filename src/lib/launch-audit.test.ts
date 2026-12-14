import { describe, expect, it } from "vitest";
import { closeChecklist } from "./ap/period-close";
import { createSeedState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { parseCsv } from "./extraction/parsers";
import { cashFlow } from "./insights";

const head = "description,quantity,unit_price,vendor,invoice_number,currency\n";

describe("one CSV is one bill", () => {
  it.each([
    ["currency", "a,1,10,V,1,EUR\nb,1,10,V,1,USD"],
    ["invoice number", "a,1,10,V,1,EUR\nb,1,10,V,2,EUR"],
    ["vendor", "a,1,10,Acme,1,EUR\nb,1,10,Other,1,EUR"],
  ])("refuses two values of %s", (label, rows) => {
    expect(() => parseCsv(head + rows, "EUR")).toThrow(`more than one ${label}`);
  });
  it("accepts repeats, blanks and a symbol for the same currency", () => {
    expect(parseCsv(head + "a,1,10,V,1,EUR\nb,1,10,v,,€", "EUR").lines).toHaveLength(2);
  });
});

describe("a re-sent copy is one debt", () => {
  const state = createSeedState();
  const open = state.invoices.filter((i) => !i.isCredit && i.paymentStatus !== "paid" && i.number === "OW-2211");
  it("is counted once in what is due and at month end", () => {
    expect(open).toHaveLength(2);
    const due = cashFlow(state.invoices, "2027-01-15").flatMap((f) => f.buckets.flatMap((b) => b.invoices));
    expect(due.filter((i) => i.number === "OW-2211")).toHaveLength(1);
    const close = closeChecklist(state, auditAll(state), "2026-12", "2027-01-15");
    expect(close.items.find((i) => i.id === "overdue")!.rows.filter((r) => r.label.endsWith("OW-2211"))).toHaveLength(1);
  });
});
