import { describe, expect, it } from "vitest";
import { safeCsvRow } from "../csv-safe";
import { createSeedState } from "../data/seed";
import { withBom } from "../download";
import { parseCsv } from "../extraction/parsers";
import { applyEvent, caseAging, lastContact, localDay } from "../recovery";
import type { Invoice, RecoveryRecord } from "../types";
import { cycleAnalytics } from "./cycle";
import { centProfile, digitTest } from "./digits";
import { spendBreakdown } from "./spend";

describe("digit forensics", () => {
  const geometric = Array.from({ length: 1000 }, (_, i) => (10 * 10 ** ((i % 997) / 997 * 3)).toFixed(2));
  it("a log-uniform sample conforms and a repeated amount does not", () => {
    expect(digitTest(geometric, "first")!.conformity).toBe("close");
    expect(digitTest(Array(200).fill("99.00"), "first")!.conformity).toBe("nonconforming");
    expect(digitTest(Array(200).fill("99.00"), "second")!.chi2Exceeded).toBe(true);
  });
  it("needs a minimum sample", () => {
    expect(digitTest(geometric.slice(0, 99), "first")).toBeNull();
    expect(centProfile(["1.00"])).toBeNull();
  });
  it("buckets cent endings and amounts just under a limit", () => {
    const p = centProfile([...Array(10).fill("99.00"), ...Array(5).fill("4.99"), ...Array(5).fill("3.17")])!;
    expect(p.buckets.map((b) => b.count)).toEqual([10, 5, 0, 0, 5]);
    expect(p.justBelow).toEqual([{ threshold: 100, count: 10 }]);
  });
});

describe("spend breakdown", () => {
  const bill = (n: number, lines: [string, string][]): Invoice => {
    const total = lines.reduce((t, l) => t + Number(l[1]), 0).toFixed(2);
    return { id: `b${n}`, vendorId: "v", vendorName: "V", number: `N${n}`, date: `2026-0${n}-01`, dueDate: `2026-0${n}-15`, currency: "EUR", lineItems: lines.map(([d, v], i) => ({ id: `${n}-${i}`, description: d, quantity: "1", unitPrice: v, total: v, kind: "item" })), subtotal: total, discounts: "0", fees: "0", taxAmount: "0", total, paymentStatus: "paid", source: "upload", createdAt: n };
  };
  it("splits every month to the cent and names the one-off", () => {
    const s = spendBreakdown([bill(1, [["Plan", "10.00"]]), bill(2, [["Plan", "10.00"]]), bill(3, [["Plan", "16.10"], ["Installation", "40.20"]])], "EUR")!;
    for (const m of s.months) expect(m.baseline + m.variable + m.oneOff + m.other).toBe(m.total);
    expect(s.months[2]).toMatchObject({ baseline: 1000, variable: 610, oneOff: 4020, delta: 4630 });
    expect(s.outliers.map((o) => o.description)).toEqual(["Installation", "Plan"]);
  });
});

describe("dispute clock and cycle analytics", () => {
  const base: RecoveryRecord = { id: "r", vendorId: "v", vendorName: "V", findingId: "i:duplicate_line:x", title: "T", amount: "100.00", currency: "EUR", status: "flagged", notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
  const asOf = localDay(Date.now());
  it("every action type counts as contact on the day it happened, including a promise of later money", () => {
    const promised = applyEvent(base, { kind: "promise", amount: "80.00", date: "2999-01-01" }, asOf);
    expect(lastContact(promised, asOf)).toBe(asOf);
    expect(caseAging(promised, asOf).daysQuiet).toBe(0);
  });
  it("a one-click status change counts as contact", () => {
    const r: RecoveryRecord = { ...base, status: "disputed", events: [{ id: "s", kind: "status", text: "Status set to disputed by you", to: "disputed", at: new Date().toISOString() }] };
    expect(caseAging(r, asOf)).toMatchObject({ daysQuiet: 0, contacted: true });
  });
  it("measures reply time, realization and yield", () => {
    let r = applyEvent(base, { kind: "contacted", date: "2026-01-01", text: "" }, asOf);
    r = applyEvent(r, { kind: "reply", date: "2026-01-05", text: "ok" }, asOf);
    r = applyEvent(r, { kind: "promise", amount: "80.00" }, asOf);
    r = applyEvent(r, { kind: "received", date: "2026-01-11", amount: "60.00" }, asOf);
    const a = cycleAnalytics([r, { ...base, id: "d", status: "dismissed" }], "EUR", asOf);
    expect(a.overall.responseDays).toBe(4);
    expect(a.overall.realization).toBe(0.75);
    expect(a.overall.netYield).toBe(0);
    expect(a.byType[0].key).toBe("duplicate_line");
  });
  it("handles the seed data", () => {
    expect(cycleAnalytics(createSeedState().recovery, "EUR", asOf).overall.cases).toBe(7);
  });
});

describe("CSV round trip", () => {
  it("keeps commas, quotes, newlines, diacritics and currency signs, with one byte-order mark", () => {
    const description = 'Röntgenfoto, "kaakoverzicht"\nÉlève €£¥₩';
    const csv = withBom(withBom([safeCsvRow(["description", "quantity", "unit_price", "vendor"]), safeCsvRow([description, "1", "18.37", "Zahnärzte Müller, GmbH"])].join("\n")));
    expect(csv.match(/\uFEFF/g)).toHaveLength(1);
    const read = parseCsv(csv, "EUR");
    expect(JSON.stringify(read)).toContain("Zahnärzte Müller, GmbH");
    expect(read.lines[0].description).toContain("Röntgenfoto, \"kaakoverzicht\"");
    expect(read.lines[0].description).toContain("€£¥₩");
  });
});
