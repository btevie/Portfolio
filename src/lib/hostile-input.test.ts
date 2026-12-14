import { describe, expect, it } from "vitest";
import { readReply } from "./reply-coach";
import { bodyFor, escalationFor } from "./escalation";
import { debitIncreases, parseBankCsv } from "./direct-debit";
import type { RecoveryRecord } from "./types";

const r = { id: "r", vendorId: "v", vendorName: "<img src=x onerror=alert(1)>", title: "t", amount: "NaN", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01", events: [{ id: "e", at: "garbage", kind: "disputed", text: "" }] } as unknown as RecoveryRecord;
const timed = (fn: () => unknown) => { const t = performance.now(); fn(); return performance.now() - t; };

describe("hostile input to the new parsers", () => {
  const nasty = ["a".repeat(200_000), "niet ".repeat(50_000), "refund ".repeat(30_000) + " not", "\u0000‮".repeat(10_000), "geen ".repeat(40_000) + "terugbetal", "x".repeat(5000).replace(/x/g, "terugbetal ")];
  it.each(nasty.map((n, i) => [i, n]))("readReply stays fast and never throws (%s)", (_i, n) => { expect(timed(() => readReply(n as string, r))).toBeLessThan(500); });
  it("bodyFor is linear on long names", () => expect(timed(() => bodyFor("ziggo ".repeat(100_000)))).toBeLessThan(500));
  it("escalation tolerates garbage dates and NaN amounts", () => { expect(() => escalationFor(r, "2026-02-01")).not.toThrow(); expect(() => escalationFor(r, "not-a-date")).not.toThrow(); });
  it("bank CSV parser survives prototype keys, huge rows and bad numbers", () => {
    const csv = ["__proto__;constructor;Datum;Naam;Af Bij;Bedrag", ...Array.from({ length: 20000 }, (_, i) => `x;y;2026010${(i % 9) + 1};${"n".repeat(50)}${i};Af;"1e999"`)].join("\n");
    expect(timed(() => parseBankCsv(csv))).toBeLessThan(3000);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(() => debitIncreases(parseBankCsv("Datum;Naam;Af Bij;Bedrag\n20260101;A;Af;Infinity\n20260201;A;Af;-5"), "2026-02-02")).not.toThrow();
  });
});
