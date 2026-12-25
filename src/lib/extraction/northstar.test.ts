import { describe, expect, it } from "vitest";
import { auditAll, owedBills } from "@/lib/data/selectors";
import { createSeedState } from "@/lib/data/seed";
import { buildInvoice } from "./build";
import { parseText } from "./parsers";
import { reconcile } from "./reconcile";
import { confirmedOf } from "./types";

/** A second version of the same bill that ends in a credit. The printed original was not available, so the row layout is assumed. */
const HEAD = `NORTHSTAR OUTPATIENT CLINIC & LABS
Medical Bill
Invoice Number: MED-2026-08419
Invoice Date: 2026-11-18
Service Period: 2026-11-03 to 2026-11-10
Due Date: 2026-12-18
Currency: USD
`;
const ROWS = [
  "99214 Office visit, established patient 1 $185.00 $185.00",
  "80053 Comprehensive metabolic panel 1 $96.00 $96.00",
  "85025 Complete blood count 1 $62.00 $62.00",
  "36415 Venipuncture 1 $18.5O $18.5O",
  "93000 Electrocardiogram 1 $57.00 $57.00",
  "Insurance contractual adjustment -210.00",
  "Insurance payment -245.00",
  "Copay paid at visit -20.00",
];
const bill = (sep: string, footer: string) => `${HEAD}${ROWS.map((r, i) => `${i + 1}${sep} ${r}`).join("\n")}\n${footer}`;
const AMOUNTS = ["185.00", "96.00", "62.00", "18.50", "57.00", "-210.00", "-245.00", "-20.00"];

/** The dates, subtotal and total lines are as the saved record quotes them; the eight rows are reconstructed to add up to them. */
const PRINTED = `NORTHSTAR OUTPATIENT CLINIC & LABS
Statement Number: MED-2026-08419
Statement Date: 2026-11-18    Due Date: 2026-12-18
Service Period: 2026-11-03 to 2026-11-05
Currency: USD
1. 99214 Office visit, established patient 1 $285.00 $285.00
2. 80053 Comprehensive metabolic panel 1 $145.00 $145.00
3. 85025 Complete blood count 1 $62.00 $62.00
4. 36415 Venipuncture 1 $18.5O $18.5O
5. 93000 Electrocardiogram 1 $118.00 $118.00
6. Insurance contractual adjustment -210.00
7. Insurance payment -245.00
8. Copay paid at visit -20.00
Subtotal (Current Charges & Adjustments) 153.50
TOTAL AMOUNT DUE 153.50`;

describe("MED-2026-08419 as printed: 153.50 due", () => {
  it.each(["text", "ocr"] as const)("reads 8 signed lines and takes nothing off twice (%s)", (method) => {
    const r = parseText(PRINTED, "EUR", method);
    expect(r.lines.map((l) => l.total)).toEqual(["285.00", "145.00", "62.00", "18.50", "118.00", "-210.00", "-245.00", "-20.00"]);
    expect(r).toMatchObject({ vendorName: "NORTHSTAR OUTPATIENT CLINIC & LABS", number: "MED-2026-08419", currency: "USD", date: "2026-11-18", dueDate: "2026-12-18", total: "153.50", discounts: "0.00" });
    expect(reconcile(r)).toMatchObject({ status: "ok", difference: "0.00" });
    expect(r.notes!.filter((n) => n.includes("18.5O"))).toHaveLength(1);
    expect(r.notes!.join(" ")).not.toMatch(/before the invoice date|left out|not counted/);
  });
});

describe("MED-2026-08419: numbered rows with money off, ending in a credit", () => {
  it.each([
    ["dotted numbers", ".", "Total Due: -$56.50"],
    ["bare numbers before the code", "", "Balance Due: -56.50"],
    ["a CR total after a summary", ".", "Total Charges: 418.50\nTotal Adjustments: -210.00\nTotal Due: 56.50 CR"],
    ["no printed total", ".", ""],
  ])("reads 8 signed lines and reconciles to the cent (%s)", (_, sep, footer) => {
    for (const method of ["text", "ocr"] as const) {
      const r = parseText(bill(sep, footer), "EUR", method);
      expect(r.lines.map((l) => l.total)).toEqual(AMOUNTS);
      expect(r).toMatchObject({ vendorName: "NORTHSTAR OUTPATIENT CLINIC & LABS", number: "MED-2026-08419", currency: "USD", date: "2026-11-18", dueDate: "2026-12-18", total: "-56.50", discounts: "0.00" });
      expect(reconcile(r)).toMatchObject({ status: "ok", difference: "0.00" });
      expect(reconcile(r).dateProblem).toBeUndefined();
      expect(r.notes!.filter((n) => n.includes("18.5O"))).toHaveLength(1);
      expect(r.notes!.join(" ")).not.toMatch(/before the invoice date/);
      expect(r.notes!.join(" ")).toContain("credit of 56.50");
    }
  });

  it("never takes the service period start for the due date", () => {
    const r = parseText(bill(".", "Total Due: -56.50").replace("Due Date: 2026-12-18\n", ""), "EUR");
    expect(r.dueDate).toBe("");
    expect(r.notes!.join(" ")).not.toMatch(/before the invoice date/);
  });

  it("saves as a credit balance that raises no date-order or arithmetic finding and is not payable", () => {
    const read = parseText(bill(".", "Total Due: -$56.50"), "EUR");
    const state = createSeedState();
    const { invoice, newVendor } = buildInvoice({ ...read, lowConfidence: [] }, state);
    const next = { ...state, invoices: [...state.invoices, invoice], vendors: [...state.vendors, newVendor!] };
    const findings = auditAll(next)[invoice.id].findings;
    expect(findings.filter((f) => f.ruleId === "dates" || /math|subtotal|total/.test(f.ruleId))).toEqual([]);
    expect(owedBills(next.invoices, next.decisions).some((o) => o.bill.id === invoice.id)).toBe(false);
  });

  it("does not list a field left blank as confirmed", () => {
    expect(confirmedOf(["number", "dueDate", "total"], { number: " ", dueDate: "2026-12-18", total: "-56.50" })).toEqual(["dueDate", "total"]);
  });
});

describe("MED-2026-08419: cross-check of the two passes", () => {
  it("has nothing to report on the clean bill, and no currency warning under an explicit header", () => {
    const r = parseText(PRINTED, "EUR");
    expect(r.conflicts).toBeUndefined();
    expect(r.medical).toBe(true);
    expect(r.notes!.join(" ")).not.toMatch(/not your usual|Needs Review/);
  });

  it("suggests the sign of the one adjustment that closes the gap, and changes no figure", () => {
    const r = parseText(PRINTED.replace("8. Copay paid at visit -20.00", "8. Copay adjustment 20.00"), "EUR");
    expect(r.lines.at(-1)!.total).toBe("20.00");
    expect(r.conflicts).toMatchObject({ residual: "-40.00" });
    expect(r.conflicts!.rows).toEqual([expect.objectContaining({ kind: "sign_hint", row: 13 })]);
    expect(r.notes!.join(" ")).toContain('Needs Review: if "Copay adjustment" is -20.00 and not 20.00');
  });

  it("does not suggest a sign for a line that is not a credit or adjustment", () => {
    const r = parseText(PRINTED.replace("8. Copay paid at visit -20.00", "8. Records handling 20.00"), "EUR");
    expect(r.conflicts!.rows.filter((c) => c.kind === "sign_hint")).toEqual([]);
  });

  it.each(["-30.00", "30.00-", "(30.00)", "CR 30.00"])("reads the credit written as %s", (credit) => {
    const r = parseText(`${HEAD}Office visit 100.00\nGoodwill ${credit}\nTotal Due: 70.00`, "EUR");
    expect(reconcile(r)).toMatchObject({ status: "ok", difference: "0.00" });
  });
});
