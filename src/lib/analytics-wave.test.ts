import { describe, expect, it } from "vitest";
import { fillMonths } from "./analytics";
import { D } from "./audit/money";
import { safeCsvCell, withBom } from "./csv-safe";
import { createSeedState } from "./data/seed";
import { auditAll, quietDays } from "./data/selectors";
import { disputeStats, findingType, responseLag } from "./dispute-analytics";
import { buildManifest, findingsCsv, verifyManifest } from "./export-pack";
import { benford, centEndings, portfolio, priceDispersion } from "./portfolio";
import { applyEvent, caseAging, nextAction } from "./recovery";
import type { RecoveryRecord } from "./types";

const base: RecoveryRecord = { id: "r", vendorId: "v", vendorName: "V", title: "T", amount: "100.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-01", updatedAt: "2026-11-01", events: [] };
const noon = (d: string) => `${d}T12:00:00.000Z`;

describe("dispute ageing", () => {
  it("a promise counts as contact on the day it was recorded, not on the day money is expected", () => {
    const r = { ...base, status: "credit_issued" as const, events: [{ id: "p", kind: "credit_issued" as const, text: "x", amount: "50.00", date: "2026-12-30", at: noon("2026-12-01") }] };
    expect(caseAging(r, "2026-12-05")).toMatchObject({ daysQuiet: 4, contacted: true });
  });
  it("one-click stage changes reset the silence", () => {
    const r = { ...base, events: [{ id: "s", kind: "status" as const, text: "Status set to disputed by you", to: "disputed" as const, at: noon("2026-12-03") }] };
    expect(caseAging(r, "2026-12-05").daysQuiet).toBe(2);
    expect(quietDays(r, new Date(2026, 11, 5, 23, 59).getTime())).toBe(2);
  });
  it("a closed case stops ageing even after later edits", () => {
    const r = { ...base, status: "recovered" as const, updatedAt: "2026-12-20", events: [{ id: "m", kind: "received" as const, text: "x", amount: "100.00", date: "2026-11-11", at: noon("2026-11-11") }] };
    expect(caseAging(r, "2026-12-25").daysOpen).toBe(10);
  });
  it("money or an undated promise clears a follow-up date that has passed, and keeps a later one", () => {
    const r = { ...base, followUpDate: "2026-11-10" };
    expect(applyEvent(r, { kind: "received", date: "2026-12-01", amount: "10.00" }, "2026-12-05").followUpDate).toBeUndefined();
    expect(applyEvent(r, { kind: "promise", amount: "10.00" }, "2026-12-05").followUpDate).toBeUndefined();
    expect(applyEvent({ ...r, followUpDate: "2026-12-20" }, { kind: "received", date: "2026-12-01", amount: "10.00" }, "2026-12-05").followUpDate).toBe("2026-12-20");
  });
  it("a case not raised yet can still be overdue", () => {
    expect(nextAction({ ...base, status: "flagged", followUpDate: "2026-12-01" }, "2026-12-05")).toMatchObject({ overdueDays: 4, tone: "bad" });
  });
});

describe("batch analytics", () => {
  it("withholds a Benford verdict on small samples and flags a flat distribution", () => {
    expect(benford([D("12")], 1).verdict).toBe("too_few");
    const flat = Array.from({ length: 900 }, (_, i) => D(String(100 + i)));
    expect(benford(flat, 1).verdict).toBe("differs");
    expect(benford(flat, 2).rows.reduce((t, r) => t + r.expected, 0)).toBeCloseTo(1, 6);
    expect(benford([D("9.99"), D("45")], 1).n).toBe(1);
  });
  it("groups cent endings so shares add to one", () => {
    const c = centEndings(["1.00", "2.50", "3.95", "4.99", "5.17"].map((v) => D(v)));
    expect(c.groups.map((g) => g.count)).toEqual([1, 1, 2, 1]);
  });
  it("recurring and one-off spend add up to the total in every currency", () => {
    for (const p of portfolio(createSeedState())) {
      expect(D(p.mix.recurring).plus(D(p.mix.oneOff)).toFixed(2)).toBe(p.mix.total);
      expect(p.mix.recurringBills + p.mix.oneOffBills).toBe(p.bills);
    }
    expect(priceDispersion(createSeedState().invoices.slice(0, 2))).toEqual([]);
    expect(portfolio({ ...createSeedState(), invoices: [] })).toEqual([]);
  });
  it("a rise is not hidden when most bills match", () => {
    const [a] = createSeedState().invoices;
    expect(priceDispersion(["100.00", "100.00", "100.00", "130.00"].map((total, n) => ({ ...a, id: `s${n}`, total })))[0].spreadPct).toBe(7.5);
  });
  it("fills missing months", () => {
    const m = (month: string) => ({ month, total: 1, invoiceIds: [], flaggedIds: [], flagged: false });
    expect(fillMonths([m("2025-11"), m("2026-02")]).map((x) => x.month)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(fillMonths([])).toEqual([]);
  });
});

describe("dispute outcomes", () => {
  it("measures promises kept, yield and response lag, per currency", () => {
    const paid: RecoveryRecord = { ...base, id: "a", status: "recovered", confirmedAmount: "80.00", recoveredAmount: "50.00", appliedAmount: "30.00", findingId: "inv-1:tax:x",
      events: [{ id: "1", kind: "disputed", text: "", date: "2026-11-02", at: noon("2026-11-02") }, { id: "2", kind: "vendor_response", text: "", date: "2026-11-06", at: noon("2026-11-06") }] };
    const [eur, usd] = disputeStats([paid, { ...base, id: "b", status: "dismissed" }, { ...base, id: "c", currency: "USD" }], "2026-12-05", "EUR");
    expect(eur.total).toMatchObject({ claimed: "200.00", promised: "80.00", refunded: "50.00", credited: "30.00", yield: 0.4, realization: 1 });
    expect(eur.responseDays).toBe(4);
    expect(usd.currency).toBe("USD");
    expect(findingType(paid).key).toBe("tax");
    expect(responseLag(base, "2026-12-05")).toBeNull();
  });
});

describe("exports", () => {
  it("drops control characters, repairs broken surrogates and keeps Unicode", () => {
    expect(safeCsvCell("Café\u0000 €\ud800")).toBe("Café €�");
    expect(safeCsvCell('a,"b"\n')).toBe('"a,""b""\n"');
    expect(withBom(withBom("x"))).toBe("﻿x");
  });
  it("a saved findings file verifies whether or not its byte-order mark survived reading", async () => {
    const state = createSeedState(), { csv, rows } = findingsCsv(state, auditAll(state));
    const manifest = await buildManifest(withBom(csv), rows);
    expect(await verifyManifest(csv, manifest)).toBe(true);
    expect(await verifyManifest(withBom(csv), manifest)).toBe(true);
    expect(await verifyManifest(`${csv}x`, manifest)).toBe(false);
  });
});
