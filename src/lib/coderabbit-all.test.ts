import { describe, expect, it } from "vitest";
import { balanceBilling } from "./domain/medical-rules";
import { billTable } from "./extraction/eml";
import type { MedicalBill } from "./types";

describe("review fixes", () => {
  it("keeps a charge that merely starts with a total word", () => {
    const html = "<table><tr><th>Description</th><th>Amount</th></tr><tr><td>Tax advisory</td><td>20.00</td></tr><tr><td>VAT (21%)</td><td></td><td>4.20</td></tr><tr><td>Total</td><td>24.20</td></tr></table>";
    const out = billTable(html);
    expect(out[0]).toContain("Tax advisory |");
    expect(out.some((l) => l.startsWith("Total:"))).toBe(true);
  });
  it("never pairs an insurer line by order when two share a code", () => {
    const line = { id: "l1", description: "99213 office visit", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" as const };
    const eob = (id: string, allowed: string) => ({ id, label: `other ${id}`, code: "99213", patientOwes: "0.00", allowed });
    expect(balanceBilling({ lineItems: [line] }, { deadlines: [], eobLines: [eob("a", "80.00"), eob("b", "90.00")] } as MedicalBill)).toEqual([]);
    expect(balanceBilling({ lineItems: [line] }, { deadlines: [], eobLines: [eob("a", "80.00")] } as MedicalBill)).toHaveLength(1);
  });
});
