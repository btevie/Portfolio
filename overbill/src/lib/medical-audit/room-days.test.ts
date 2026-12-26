import { describe, expect, it } from "vitest";
import { roomDayChecks } from "./checks";
import type { ProviderBill } from "./types";

const bill = (units: number, description = "Room and board, semi-private"): ProviderBill => ({ currency: "USD", admitDate: "2026-03-01", dischargeDate: "2026-03-04", lines: [{ id: "a", description, units, amountMinor: units * 100_000 }] });

describe("room days", () => {
  it("questions the days beyond the nights of the stay", () => {
    const [f] = roomDayChecks(bill(4));
    expect(f.amountMinor).toBe(100_000);
    expect(f.lineAmounts).toEqual({ a: 100_000 });
  });
  it("stays quiet when the count fits, or the line is not a room", () => {
    expect(roomDayChecks(bill(3))).toEqual([]);
    expect(roomDayChecks(bill(9, "Physical therapy"))).toEqual([]);
    expect(roomDayChecks({ ...bill(9), dischargeDate: undefined })).toEqual([]);
  });
});
