import { describe, expect, it } from "vitest";
import { createSeedState } from "@/lib/data/seed";
import type { Invoice } from "@/lib/types";
import { amountSpikes, findCycle, offCycle, periodogram, rayleighPower, spectralCadence, type Hit } from "../level16/spectralCycle";
import { aliasDuplicates, aliasKey, clusterNames, sameMerchant, splitPairs, type Charge } from "../level17/aliasCluster";
import { cdfDistance, digitForensics } from "../level18/digitForensics";
import { aliasRead, cadenceRead, digitRead } from ".";

const day = (iso: string) => Date.parse(iso) / 86_400_000;
const every = (step: number, n: number, cents = 1999, from = "2025-01-03"): Hit[] => Array.from({ length: n }, (_, i) => ({ id: `h${i}`, day: day(from) + i * step, cents }));
const monthly = (n: number, cents: (i: number) => number = () => 1999): Hit[] => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, day: Date.UTC(2025, i, 15) / 86_400_000, cents: cents(i) }));

describe("level 16: cadence", () => {
  it("separates 28-day, 30-day and calendar-month billing", () => {
    expect(findCycle(every(28, 13))).toMatchObject({ kind: "28-day", perYear: 13 });
    expect(findCycle(every(30, 13))).toMatchObject({ kind: "30-day", perYear: 12 });
    expect(findCycle(monthly(13))).toMatchObject({ kind: "monthly", perYear: 12 });
  });
  it("peaks at the true period, not a harmonic, and scores the other cycle low", () => {
    const days = every(28, 20).map((h) => h.day);
    expect(periodogram(days)!.periodDays).toBeCloseTo(28, 0);
    expect(rayleighPower(days, 28)).toBeCloseTo(1, 6);
    expect(rayleighPower(days, 30)).toBeLessThan(0.3);
    expect(periodogram(every(30, 20).map((h) => h.day))!.periodDays).toBeCloseTo(30, 0);
  });
  it("keeps the schedule through a missed bill and an extra one, and reports the extra", () => {
    const hits = every(28, 12).filter((h) => h.id !== "h4");
    hits.push({ id: "extra", day: hits[6].day + 2, cents: 1999 });
    const cycle = findCycle(hits)!;
    expect(cycle.kind).toBe("28-day");
    expect(offCycle(hits, cycle)).toEqual([{ id: "extra", otherId: hits[6].id, gapDays: 2, sameAmount: true }]);
  });
  it("finds quarterly and semi-annual amount spikes", () => {
    expect(amountSpikes(monthly(12, (i) => (i % 3 === 2 ? 9000 : 2000)))).toMatchObject({ every: "quarterly", usualCents: 2000 });
    expect(amountSpikes(monthly(18, (i) => (i % 6 === 5 ? 9000 : 2000)))?.every).toBe("semi-annual");
    expect(amountSpikes(monthly(12))).toBeNull();
    expect(spectralCadence(monthly(18, (i) => (i % 3 === 2 ? 9000 : 2000))).amountPeak?.periodDays).toBeGreaterThan(80);
  });
  it("says nothing on a short or irregular history", () => {
    expect(findCycle(every(28, 4))).toBeNull();
    expect(findCycle([0, 11, 60, 75, 160, 164].map((d, i) => ({ id: `${i}`, day: d, cents: 100 })))?.kind).toBe("irregular");
  });
});

const charge = (id: string, name: string, at: string, cents: number, over: Partial<Charge> = {}): Charge => ({ id, name, vendorId: name, currency: "EUR", day: day(at), cents, ...over });

describe("level 17: aliases and split charges", () => {
  it("cleans processor prefixes, web addresses and reference codes", () => {
    for (const raw of ["PAYPAL *NETFLIX", "www.netflix.com", "Netflix B.V.", "NETFLIX*AB1234"]) expect(aliasKey(raw)).toBe("netflix");
    expect(sameMerchant("spotify premi", "spotify premium")).toBe(true);
    expect(sameMerchant("vodafone", "vodacom")).toBe(false);
    expect(sameMerchant("storage unit 1", "storage unit 2")).toBe(false);
    const c = clusterNames(["Netflix", "NETFLIX.COM", "Ziggo"]);
    expect(c.get("Netflix")).toBe(c.get("NETFLIX.COM"));
    expect(c.get("Netflix")).not.toBe(c.get("Ziggo"));
  });
  it("flags the same amount under two names, not the same name or another currency", () => {
    const pair = [charge("a", "Netflix", "2025-03-01", 1599), charge("b", "PAYPAL *NETFLIX.COM", "2025-03-03", 1599)];
    expect(aliasDuplicates(pair)).toMatchObject([{ gapDays: 2, exact: true }]);
    expect(aliasDuplicates([pair[0], { ...pair[1], name: "Netflix", vendorId: "Netflix" }])).toEqual([]);
    expect(aliasDuplicates([pair[0], { ...pair[1], currency: "USD" }])).toEqual([]);
    expect(aliasDuplicates([pair[0], { ...pair[1], day: pair[0].day + 6 }])).toEqual([]);
  });
  it("clusters a split pair against the usual charge", () => {
    const usual = ["2025-01-01", "2025-02-01", "2025-03-01"].map((d, i) => charge(`u${i}`, "Acme Hosting", d, 10000));
    const parts = [charge("p1", "Acme Hosting", "2025-04-01", 6000), charge("p2", "ACME HOSTING BV", "2025-04-02", 4000)];
    expect(splitPairs([...usual, ...parts])).toMatchObject([{ sumCents: 10000, usualCents: 10000, gapDays: 1 }]);
    expect(splitPairs([...usual.slice(1), ...parts])).toEqual([]); // two earlier charges are not a usual amount
    expect(splitPairs([...usual, parts[0], { ...parts[1], day: parts[1].day + 10 }])).toEqual([]);
  });
});

describe("level 18: digit screens and small samples", () => {
  it("computes K-S and Kuiper distances", () => {
    expect(cdfDistance([1, 0, 1], [1 / 3, 1 / 3, 1 / 3]).ks).toBeCloseTo(1 / 6);
    expect(cdfDistance([1, 0, 1], [1 / 3, 1 / 3, 1 / 3]).kuiper).toBeCloseTo(1 / 3);
  });
  it("computes nothing under 50 amounts and never flags under the test size", () => {
    const tiny = digitForensics(Array.from({ length: 49 }, () => 9900));
    expect(tiny.firstTwo).toMatchObject({ status: "insufficient", ks: null, flag: false });
    expect(tiny.roundShare).toBeNull();
    const small = digitForensics(Array.from({ length: 150 }, (_, i) => 9900 + i));
    expect(small.firstTwo).toMatchObject({ status: "indicative", flag: false });
    expect(small.firstTwo.ks).toBeGreaterThan(small.firstTwo.ksLimit!);
  });
  it("does not flag repeated prices, however many", () => {
    const d = digitForensics(Array.from({ length: 1000 }, () => 999));
    expect([d.firstTwo.flag, d.cents!.flag, d.lastDigit!.flag]).toEqual([false, false, false]);
  });
  it("flags a large invented-looking set and passes a Benford-shaped one", () => {
    const flat = digitForensics(Array.from({ length: 600 }, (_, i) => 90000 + i * 10));
    expect(flat.firstTwo.flag).toBe(true);
    expect(flat.lastDigit!.flag).toBe(true);
    const natural = digitForensics(Array.from({ length: 600 }, (_, i) => Math.round(1000 * 10 ** ((i + 0.5) / 600))));
    expect(natural.firstTwo).toMatchObject({ status: "testable", flag: false });
  });
  it("skips cent screens for currencies without two decimals", () => {
    expect(digitForensics([100, 200], 0)).toMatchObject({ cents: null, lastDigit: null, roundShare: null });
  });
});

describe("levels 16–18 on saved bills", () => {
  const base = createSeedState().invoices[0];
  const bill = (id: string, vendorName: string, date: string, total: string): Invoice => ({ ...base, id, vendorId: vendorName, vendorName, number: id, date, total, currency: "EUR", isCredit: false, voided: undefined, source: "upload", extraction: "csv", lineItems: [] });
  it("reads exact cents, ignores voided bills and leaves the input untouched", () => {
    const all = [bill("a", "Netflix", "2025-03-01", "0.29"), bill("b", "NETFLIX.COM", "2025-03-02", "0.29")], copy = structuredClone(all);
    expect(aliasRead(all[0], all, 5).duplicates).toMatchObject([{ exact: true, a: { cents: 29 } }]);
    expect(aliasRead(all[0], [all[0], { ...all[1], voided: { on: "2025-03-03" } }], 5).duplicates).toEqual([]);
    expect(all).toEqual(copy);
  });
  it("runs on the demo data without a flag from thin samples", () => {
    const { invoices } = createSeedState();
    for (const i of invoices) {
      expect(() => cadenceRead(i, invoices)).not.toThrow();
      expect(digitRead(i, invoices).firstTwo.flag).toBe(false);
    }
  });
});
