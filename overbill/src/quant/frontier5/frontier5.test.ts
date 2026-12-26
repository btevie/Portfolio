import { describe, expect, it } from "vitest";
import type { Invoice, InvoiceLineItem, Vendor } from "@/lib/types";
import { categoryCents, compositionShift, jensenShannon, structuralDiff, type DriftLine } from "./compositionDrift";
import { rankChannels } from "./escalationMatrix";
import { splitExact } from "./fairSplit";
import { proofFor, statementDrift, toMicro } from "./index";
import { buildProof, grossCents, usageCents, verifyProof, verifyTotal, type TariffRules, type UsageRule } from "./tariffProof";

/** 100 units at 0.20, then 0.15, on exactly `q` units. */
const usage = (q: number, bandBps = 0): UsageRule => ({ id: "kwh", bandBps, includedMicro: 0, tiers: [{ upToMicro: 100_000_000, rateMicro: 200_000 }, { rateMicro: 150_000 }], quantity: { minMicro: q * 1e6, maxMicro: q * 1e6, stepMicro: 0 } });

describe("level 13: tariff verifier", () => {
  it("prices tiers in exact cents and rounds tax half-up", () => {
    expect(usageCents(usage(150), 150_000_000)).toBe(2750);
    expect(grossCents(50, 2100)).toBe(61); // 10.5 rounds to 11
    expect(grossCents(2750, 2100)).toBe(3328);
  });
  it("returns the exact residual witness when no allowed fee reaches the total", () => {
    const rules: TariffRules = { usage: [usage(150, 2100)], fees: [{ id: "admin", bandBps: 2100, ranges: [[0, 0], [100, 500]] }] };
    const over = verifyTotal(4000, rules); // the most allowed is (2750 + 500) * 1.21 = 3933
    expect(over).toMatchObject({ status: "unreachable", residualCents: 67, maxCents: 3933, minCents: 3328, nearest: { totalCents: 3933, values: { admin: 500, kwh: 150_000_000 } } });
    expect(verifyTotal(3400, rules)).toMatchObject({ status: "unreachable", residualCents: -49 }); // the gap between no fee and the smallest fee
    expect(verifyTotal(3449, rules)).toMatchObject({ status: "reachable", residualCents: 0 });
  });
  it("finds a tax-rounding hole and honours the tolerance", () => {
    const rules: TariffRules = { usage: [], fees: [{ id: "f", bandBps: 2100, ranges: [[0, 100]] }] };
    const reachable = new Set(Array.from({ length: 101 }, (_, n) => grossCents(n, 2100)));
    for (let t = 0; t <= 121; t++) expect(verifyTotal(t, rules).status).toBe(reachable.has(t) ? "reachable" : "unreachable");
    const hole = Array.from({ length: 121 }, (_, t) => t).find((t) => !reachable.has(t))!;
    expect(verifyTotal(hole, rules, 1).status).toBe("within-rounding");
  });
  it("matches brute force over quantities, two tax bands and a combined fee cap", () => {
    const rules: TariffRules = {
      usage: [{ ...usage(0, 900), quantity: { minMicro: 0, maxMicro: 30_000_000, stepMicro: 3_000_000 } }],
      fees: [{ id: "a", bandBps: 2100, ranges: [[0, 40]] }, { id: "b", bandBps: 900, ranges: [[10, 30]] }],
      feeCapCents: 50,
    };
    const all: number[] = [];
    for (let q = 0; q <= 10; q++) for (let a = 0; a <= 40; a++) for (let b = 10; b <= 30; b++) if (a + b <= 50) all.push(grossCents(q * 60 + b, 900) + grossCents(a, 2100));
    for (let billed = 0; billed <= 800; billed += 7) {
      const best = Math.min(...all.map((t) => Math.abs(billed - t)));
      expect(Math.abs(verifyTotal(billed, rules).residualCents!)).toBe(best);
    }
    expect(verifyTotal(0, rules)).toMatchObject({ minCents: Math.min(...all), maxCents: Math.max(...all) });
  });
  it("says undetermined instead of guessing, and rejects malformed rules", () => {
    const wide = (id: string) => ({ id, bandBps: 0, ranges: [[0, 100_000]] as [number, number][] });
    expect(verifyTotal(5, { usage: [], fees: [wide("a"), wide("b"), wide("c")] }).status).toBe("undetermined");
    expect(verifyTotal(5, { usage: [], fees: [{ id: "a", bandBps: 0, ranges: [[5, 1]] }] }).status).toBe("invalid");
    expect(verifyTotal(5.5, { usage: [usage(1)], fees: [] }).status).toBe("invalid");
  });
  it("seals a deterministic proof that any edit breaks", () => {
    const rules: TariffRules = { usage: [usage(150)], fees: [] };
    const p = buildProof("tariff-lines", 3000, rules)!;
    expect(p).toEqual(buildProof("tariff-lines", 3000, rules));
    expect(p.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(p.residualCents).toBe(250);
    expect(verifyProof(JSON.parse(JSON.stringify(p)))).toBe(true);
    expect(verifyProof({ ...p, residualCents: 0 })).toBe(false);
    expect(verifyProof({ nonsense: true })).toBe(false);
  });
});

const item = (description: string, total: string, extra: Partial<InvoiceLineItem> = {}): InvoiceLineItem => ({ id: description, description, quantity: "1", unitPrice: total, total, kind: "item", ...extra });
const bill = (id: string, date: string, lineItems: InvoiceLineItem[], total: string, extra: Partial<Invoice> = {}) =>
  ({ id, vendorId: "v", vendorName: "Volt", number: id, date, dueDate: date, currency: "EUR", lineItems, subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, createdAt: 1, ...extra }) as unknown as Invoice;
const vendor = { id: "v", name: "Volt", contract: { tariffs: [{ match: "energy", currency: "EUR", tiers: [{ price: "0.20" }] }], feeRules: [{ id: "r", match: "admin", currency: "EUR", allowed: true, maxAmount: "2.00" }] } } as unknown as Vendor;

describe("level 13: saved bills", () => {
  const lines = (fee: string) => [item("Energy supply", "20.00", { quantity: "100", unitPrice: "0.20", taxRate: "21" }), item("Admin fee", fee, { kind: "fee", taxRate: "21" })];
  it("tests the whole total when every line has a rule, and finds the excess over a fee cap", () => {
    expect(proofFor(bill("a", "2026-10-01", lines("2.00"), "26.62", { taxAmount: "4.62" }), vendor)).toMatchObject({ scope: "bill", status: "reachable", residualCents: 0 });
    expect(proofFor(bill("b", "2026-10-01", lines("5.00"), "30.25", { taxAmount: "5.25" }), vendor)).toMatchObject({ scope: "bill", status: "unreachable", residualCents: 363 });
  });
  it("narrows to the tariff lines when another line has no rule", () => {
    const p = proofFor(bill("c", "2026-10-01", [item("Energy supply", "25.00", { quantity: "100" }), item("Hardware", "9.00")], "34.00"), vendor);
    expect(p).toMatchObject({ scope: "tariff-lines", status: "unreachable", residualCents: 500 });
  });
  it("makes no claim without declared rules or for tax-inclusive prices", () => {
    expect(proofFor(bill("d", "2026-10-01", lines("2.00"), "26.62"), undefined)).toBeNull();
    expect(proofFor(bill("e", "2026-10-01", [item("Energy supply", "24.20", { quantity: "100" })], "24.20", { taxAmount: "4.20" }), vendor)).toBeNull();
  });
  it("reads decimals as integer millionths", () => {
    expect([toMicro("0.156789"), toMicro("12"), toMicro("-1"), toMicro("1e3")]).toEqual([156_789, 12_000_000, null, null]);
  });
});

const d = (description: string, cents: number, kind: "item" | "fee" = "item"): DriftLine => ({ description, cents, kind });

describe("level 14: composition and wording drift", () => {
  it("is exactly zero for identical and for proportional bills", () => {
    expect(jensenShannon([9500, 500, 0, 2100], [9500, 500, 0, 2100])).toBe(0);
    expect(jensenShannon([1, 2, 3], [3, 6, 9])).toBe(0);
    const lines = [d("Plan", 4000), d("Fuel surcharge", 300, "fee")];
    expect(compositionShift(categoryCents(lines, 900), categoryCents(lines, 900), 5200, 5200)).toMatchObject({ jsd: 0, shifted: false, silent: false });
    expect(structuralDiff(lines, lines)).toEqual({ score: 0, renamed: [], added: [], removed: [] });
  });
  it("is symmetric, one bit at most, and null with nothing to share", () => {
    expect(jensenShannon([3, 1], [1, 3])).toBeCloseTo(jensenShannon([1, 3], [3, 1])!, 12);
    expect(jensenShannon([1, 0], [0, 1])).toBeCloseTo(1, 12);
    expect(jensenShannon([0, 0], [1, 1])).toBeNull();
  });
  it("flags surcharges rising under a flat total", () => {
    const before = categoryCents([d("Service plan", 9700), d("Fuel surcharge", 300, "fee")], 0);
    const after = categoryCents([d("Service plan", 9000), d("Fuel surcharge", 1050, "fee")], 0);
    const shift = compositionShift(before, after, 10_000, 10_050)!;
    expect(shift).toMatchObject({ shifted: true, silent: true, totalChangeBps: 50 });
    expect(shift.moves.map((x) => x.category)).toContain("surcharges");
  });
  it("finds a renamed line, but not a new month on the same line", () => {
    const month = structuralDiff([d("Hosting November 2026", 1000)], [d("Hosting December 2026", 1000)]);
    expect(month).toMatchObject({ score: 0, renamed: [] });
    const r = structuralDiff([d("Broadband subscription", 3500), d("Router rental", 500)], [d("Misc adj X7", 3500), d("Router rental", 500)]);
    expect(r.renamed).toEqual([{ from: "Broadband subscription", to: "Misc adj X7", cents: 3500, vaguer: true }]);
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThanOrEqual(1);
  });
  it("compares a saved bill with the one before it", () => {
    const a = bill("p", "2026-09-01", [item("Plan", "97.00"), item("Surcharge", "3.00", { kind: "fee" })], "100.00");
    const b = bill("q", "2026-10-01", [item("Plan", "90.00"), item("Surcharge", "10.00", { kind: "fee" })], "100.00");
    expect(statementDrift(b, [b, a])?.shift?.silent).toBe(true);
    expect(statementDrift(a, [b, a])).toBeNull();
  });
});

describe("level 15: escalation and fair split", () => {
  it("ranks channels by exact-cent net recovery after friction", () => {
    const big = rankChannels(20_000);
    expect(big.map((c) => c.id)).toEqual(["notice", "retention", "chat"]);
    expect(big[0]).toMatchObject({ expectedCents: 13_000, frictionCents: 1650, netCents: 11_350 });
    const small = rankChannels(1500);
    expect(small[0]).toMatchObject({ id: "chat", netCents: -20 });
    expect(rankChannels(0)).toEqual([]);
  });
  it("splits by weight with the largest remainders first", () => {
    expect(splitExact(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(splitExact(100, [2, 1, 4])).toEqual([29, 14, 57]);
    expect(splitExact(-1000, [1, 1, 1])).toEqual([-334, -333, -333]);
    expect(splitExact(5, [0, 1])).toEqual([0, 5]);
    expect([splitExact(5, []), splitExact(5, [0, 0]), splitExact(5.5, [1]), splitExact(5, [-1, 2])]).toEqual([null, null, null, null]);
  });
  it("always conserves the integer total, within a cent of each exact share", () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let k = 0; k < 2000; k++) {
      const total = k % 50 === 0 ? Number.MAX_SAFE_INTEGER - next(1000) : next(10_000_000), weights = Array.from({ length: 1 + next(12) }, () => next(1000));
      if (!weights.some(Boolean)) continue;
      const shares = splitExact(total, weights)!;
      expect(shares.reduce((a, s) => a + BigInt(s), BigInt(0))).toBe(BigInt(total));
      const sum = BigInt(weights.reduce((a, w) => a + w, 0));
      shares.forEach((s, i) => { const off = BigInt(s) * sum - BigInt(total) * BigInt(weights[i]); expect(off < sum && off > -sum).toBe(true); });
    }
  });
});
