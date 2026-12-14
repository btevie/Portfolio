import { describe, expect, it } from "vitest";
import { carryEdits } from "./bill-ops";
import { createSeedState } from "./data/seed";

const bill = () => ({ ...createSeedState().invoices[0], total: "100.00", paymentStatus: "unpaid" as const });

describe("replacing an earlier read", () => {
  it("keeps a fully paid bill paid", () => {
    expect(carryEdits({ ...bill(), paymentStatus: "paid" }, { ...bill(), id: "new" }).paymentStatus).toBe("paid");
  });
  it("records the earlier payment as part payment when the new total is higher", () => {
    const out = carryEdits({ ...bill(), paymentStatus: "paid" }, { ...bill(), id: "new", total: "120.00" });
    expect(out.paidAmount).toBe("100.00");
    expect(out.paymentStatus).toBe("unpaid");
  });
});
