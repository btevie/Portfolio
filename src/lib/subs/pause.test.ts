import { describe, expect, it } from "vitest";
import { upcomingDeadlines } from "../deadlines";
import { createSeedState } from "../data/seed";
import { allSubs, summarize, upcomingRenewals, renewalsInMonth, EMPTY_STORE, type SubStore } from "./engine";

const plan = { id: "1", name: "Gym", amount: 30, currency: "EUR", cadence: "monthly" as const, nextDate: "2026-01-31" };
const store = (pausedUntil?: Record<string, string>): SubStore => ({ ...EMPTY_STORE, manual: [plan], ...(pausedUntil ? { pausedUntil } : {}) });
const gym = (s: SubStore, asOf: string) => allSubs([], [], s, asOf)[0];

describe("paused plans", () => {
  it("are left out of totals and charge lists until the pause ends", () => {
    const s = gym(store({ "m:1": "2026-04-10" }), "2026-02-01");
    expect(s.paused).toBe("2026-04-10");
    expect(s.nextDate).toBe("2026-04-30");
    expect(summarize([s], "EUR").monthly).toBe(0);
    expect(upcomingRenewals([s], "2026-02-01", 60)).toEqual([]);
    expect(renewalsInMonth([s], 2026, 2)).toEqual([]);
    expect(renewalsInMonth([s], 2026, 3).map((r) => r.date)).toEqual(["2026-04-30"]);
  });
  it("count again from the resume day", () => {
    const s = gym(store({ "m:1": "2026-04-10" }), "2026-04-10");
    expect(s.paused).toBeUndefined();
    expect(summarize([s], "EUR").monthly).toBe(30);
  });
  it("put the pause end and a warranty date in the calendar", () => {
    const state = createSeedState();
    const out = upcomingDeadlines(state, {}, Date.parse("2026-02-01T12:00:00Z"), [gym(store({ "m:1": "2026-04-10" }), "2026-02-01")], { [state.invoices[0].id]: "2027-01-05" });
    expect(out.map((d) => d.title)).toContain("Pause ends: Gym");
    expect(out.map((d) => d.title)).toContain(`Return or warranty ends: ${state.invoices[0].vendorName}`);
  });
});

describe("shared plans", () => {
  it("show your part, rounded up to the cent, and leave totals at the full charge", () => {
    const s = gym({ ...store(), shares: { "m:1": 7 } }, "2026-02-01");
    expect([s.people, s.myMonthly]).toEqual([7, 4.29]);
    expect(summarize([s], "EUR").monthly).toBe(30);
  });
});
