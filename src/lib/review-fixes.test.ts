import { describe, expect, it } from "vitest";
import { contractCountdowns } from "./contract-end";
import { splitEvenly } from "./split";
import type { Vendor } from "./types";

const v = (end: string, noticeDays?: number): Vendor => ({ id: "v", name: "Ziggo", category: "Telecom", billing: "fixed", monitoring: { enabled: true, notify: true }, contract: { renewalDate: end, ...(noticeDays !== undefined ? { noticeDays } : {}) } });
const now = Date.UTC(2026, 0, 1);

describe("contract cancel-by date", () => {
  it("defaults to one calendar month, clamped to a shorter month", () => {
    expect(contractCountdowns([v("2026-03-31")], now)[0].cancelBy).toBe("2026-02-28");
    expect(contractCountdowns([v("2026-03-15")], now)[0].cancelBy).toBe("2026-02-15");
    expect(contractCountdowns([v("2026-01-31")], now)[0].cancelBy).toBe("2025-12-31");
    expect(contractCountdowns([v("2024-03-31")], Date.UTC(2024, 0, 1))[0].cancelBy).toBe("2024-02-29"); // leap year
  });
  it("an entered number of days is taken literally", () => { expect(contractCountdowns([v("2026-03-31", 30)], now)[0].cancelBy).toBe("2026-03-01"); });
});

describe("split bill edge cases", () => {
  it("an empty list gives no shares instead of throwing", () => { expect(splitEvenly("10.00", [])).toEqual([]); });
  it("leftover cents are never lost", () => { expect(splitEvenly("10.00", ["a", "b", "c"]).map((s) => s.amount)).toEqual(["3.34", "3.33", "3.33"]); });
});
