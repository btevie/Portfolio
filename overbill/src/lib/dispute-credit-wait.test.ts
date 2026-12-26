import { describe, expect, it } from "vitest";
import { CREDIT_WAIT_CHASE, CREDIT_WAIT_NUDGE, creditWaits } from "./dispute-credit-wait";
import type { RecoveryRecord } from "./types";

const rec = (o: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id: "r1", vendorId: "v", vendorName: "Acme", title: "Double charge", amount: "100.00", currency: "EUR", status: "credit_issued", notes: "", createdAt: "2026-10-01", updatedAt: "2026-11-01", events: [{ id: "e1", at: "2026-11-01T10:00:00", kind: "credit_issued", text: "Credit promised", date: "2026-11-01" }], ...o });

describe("creditWaits", () => {
  it("ages a promised credit in whole days and bands it", () => {
    expect(creditWaits([rec()], "2026-11-05")[0]).toMatchObject({ days: 4, band: "waiting", owed: "100.00" });
    expect(creditWaits([rec()], "2026-11-15")[0].band).toBe("aging");
    expect(creditWaits([rec()], "2026-12-01")[0].band).toBe("overdue");
    expect(CREDIT_WAIT_NUDGE).toBeLessThan(CREDIT_WAIT_CHASE);
  });
  it("counts only what is still owed, in integer minor units", () => {
    const w = creditWaits([rec({ confirmedAmount: "100.10", appliedAmount: "30.05", recoveredAmount: "20.02" })], "2026-11-05")[0];
    expect(w.owedMinor).toBe(BigInt(5003));
    expect(w.owed).toBe("50.03");
    expect(creditWaits([rec({ currency: "JPY", amount: "1500", confirmedAmount: "1500" })], "2026-11-05")[0].owedMinor).toBe(BigInt(1500));
  });
  it("skips closed, unpromised and fully settled cases", () => {
    expect(creditWaits([rec({ status: "recovered" }), rec({ id: "r2", status: "disputed" }), rec({ id: "r3", status: "dismissed" })], "2026-12-01")).toEqual([]);
    expect(creditWaits([rec({ confirmedAmount: "100.00", recoveredAmount: "100.00" })], "2026-12-01")).toEqual([]);
  });
  it("orders oldest promise first and ignores promises dated in the future", () => {
    const newer = rec({ id: "r2", events: [{ id: "e2", at: "2026-11-20T10:00:00", kind: "credit_issued", text: "x", date: "2026-11-20" }] });
    expect(creditWaits([newer, rec()], "2026-12-01").map((w) => w.id)).toEqual(["r1", "r2"]);
    expect(creditWaits([rec()], "2026-10-01")).toEqual([]);
    expect(creditWaits([rec()], "garbage")).toEqual([]);
  });
});
