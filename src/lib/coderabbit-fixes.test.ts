import { describe, expect, it } from "vitest";
import { carryEdits } from "./bill-ops";
import { createSeedState } from "./data/seed";
import { reconcile } from "./quant/reconcile";
import type { Invoice } from "./types";

const base = createSeedState().invoices[0];
const bill = (p: Partial<Invoice>): Invoice => ({ ...base, id: "a", extraction: "text", isCredit: false, paymentStatus: "unpaid", ...p });
const debit = (description: string) => [{ date: "2026-12-01", description, amount: "50.00", line: 2 }];

describe("review fixes", () => {
  it("does not match a vendor on a shared generic word alone", () => {
    const inv = bill({ vendorName: "Delta Energy", number: "INV-100", total: "50.00" });
    expect(reconcile(debit("OMEGA ENERGY INV-100"), [inv])).toEqual([]);
    expect(reconcile(debit("DELTA INV-100"), [inv])).toHaveLength(1);
  });
  it("carries the vendor id along with a corrected vendor name", () => {
    const older = bill({ vendorName: "Right Name", vendorId: "v-right", edits: { vendorName: { from: "Wrong", to: "Right Name", at: "2026-12-01" } } });
    expect(carryEdits(older, bill({ id: "b", vendorName: "Wrong", vendorId: "v-wrong" })).vendorId).toBe("v-right");
  });
});
