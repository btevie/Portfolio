import { describe, expect, it } from "vitest";
import { applyEdit } from "./bill-ops";
import { actions, getSnapshotState } from "./data/store";
import { createSeedState } from "./data/seed";
import { payTiming } from "./quant/pay-timing";

const bill = () => ({ ...createSeedState().invoices[0], total: "71.65", paymentStatus: "unpaid" as const });

describe("review fixes", () => {
  it("marks a bill paid when a corrected total is covered by the part payment", () => {
    const out = applyEdit({ ...bill(), paidAmount: "45.01" }, "total", "45.00", "2026-12-05");
    expect(out.paymentStatus).toBe("paid");
    expect(out.paidAmount).toBeUndefined();
  });
  it("does not suggest an empty pay date", () => {
    expect(payTiming([{ ...bill(), dueDate: "", lineItems: [] }], "2026-12-05")[0].payOn).toBe("2026-12-05");
  });
  it("ignores a stale undo after a later change", () => {
    let restore = () => {};
    const g = globalThis as { window?: unknown };
    const had = g.window;
    const target = new EventTarget();
    target.addEventListener("overbill:undo", (e) => { restore = (e as CustomEvent<{ restore: () => void }>).detail.restore; });
    g.window = target;
    try {
      actions.startEmpty();
      actions.updateUser({ name: "Later change" });
      restore();
      expect(getSnapshotState().user.name).toBe("Later change");
      expect(getSnapshotState().invoices).toHaveLength(0);
    } finally { g.window = had; }
  });
});
