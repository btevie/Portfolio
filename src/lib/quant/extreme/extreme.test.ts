import { describe, expect, it } from "vitest";
import { createSeedState } from "../../data/seed";
import { auditAll, today } from "../../data/selectors";
import { configFromSettings } from "../../audit/engine";
import { sha256Hex } from "../../state-ledger";
import { chiSquareSf, normInv } from "./core";
import { copulaScore, type FeatureRow } from "./copula";
import { disputeStrategy } from "./dispute-game";
import { particleFilter, priceCurve, invertCurve, systematicResample, ukfPredict, type PricingCurve } from "./filters";
import { buildNetwork } from "./network";
import { auditLeaves, buildReceipt, followPath, merklePath, merkleRoot, verifyReceipt } from "./proof";
import { redTeam } from "./redteam";
import { findCycle, haarEnergy, spectrum } from "./spectral";

const curve: PricingCurve = { tiers: [{ upTo: 100, priceMicros: 200_000 }, { priceMicros: 100_000 }], volumeDiscounts: [{ from: 500, bps: 500 }], fixedFeeCents: 250, taxBands: [{ upToCents: 5000, bps: 900 }, { bps: 2100 }], lateFee: { bpsPerPeriod: 100, periods: 2 } };

describe("stat helpers", () => {
  it("match textbook values", () => {
    expect(normInv(0.975)).toBeCloseTo(1.959964, 5);
    expect(chiSquareSf(3.841459, 1)).toBeCloseTo(0.05, 4);
    expect(chiSquareSf(5.991465, 2)).toBeCloseTo(0.05, 4);
    expect(chiSquareSf(11.0705, 5)).toBeCloseTo(0.05, 4);
  });
});

describe("filters", () => {
  const history = [100, 110, 105, 120, 115, 118, 112].map((u) => priceCurve(u, curve));
  it("price a non-linear curve in whole cents and invert it", () => {
    expect(priceCurve(0, { tiers: curve.tiers })).toBe(0);
    expect(priceCurve(150, { tiers: curve.tiers })).toBe(2500);
    expect(Number.isInteger(priceCurve(733.3, curve))).toBe(true);
    expect(invertCurve(2500, { tiers: curve.tiers })).toBeCloseTo(150, 0);
  });
  it("flag a jump and not an ordinary bill, repeatably", () => {
    const normal = priceCurve(116, curve), high = priceCurve(260, curve);
    expect(Math.abs(ukfPredict(history, normal, curve)!.z)).toBeLessThan(2);
    expect(ukfPredict(history, high, curve)!.z).toBeGreaterThan(5);
    const a = particleFilter(history, high, curve, "s")!;
    expect(a).toEqual(particleFilter(history, high, curve, "s"));
    expect(a.excessOverP95Cents).toBeGreaterThan(0);
    expect(particleFilter(history, normal, curve, "s")!.excessOverP95Cents).toBe(0);
    expect(a.histogram.reduce((s, h) => s + h.share, 0)).toBeCloseTo(1, 8);
  });
  it("guard short and flat history", () => {
    expect(ukfPredict([1, 2], 3)).toBeNull();
    expect(particleFilter([], 3)).toBeNull();
    expect(ukfPredict([0, 0, 0], 0)!.z).toBeCloseTo(0, 5);
    expect(Number.isFinite(particleFilter([500, 500, 500], 9_999_999)!.p50)).toBe(true);
  });
  it("resample systematically", () => {
    expect(systematicResample([0, 0, 1, 0], 0.5)).toEqual([2, 2, 2, 2]);
    expect(systematicResample([1, 1], 0.5)).toEqual([0, 1]);
  });
});

describe("spectral", () => {
  const third = [100, 101, 160, 99, 100, 161, 101, 100, 159, 100, 99, 162].map((v) => v * 100);
  it("finds every third bill inflated", () => {
    const c = findCycle(third)!;
    expect(c).toMatchObject({ period: 3, phase: 2, hitsLatest: true });
    expect(c.extra).toBeGreaterThan(5500);
    expect(spectrum(third).dominantPeriod).toBeCloseTo(3, 5);
    expect(haarEnergy(third).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 8);
  });
  it("stays quiet on flat, trending, short or noisy series", () => {
    expect(findCycle(Array(12).fill(500))).toBeNull();
    expect(findCycle(Array.from({ length: 12 }, (_, i) => 1000 + i * 50))).toBeNull();
    expect(findCycle([1, 9, 1])).toBeNull();
    expect(findCycle([103, 98, 101, 97, 105, 99, 100, 104, 96, 102, 98, 101].map((v) => v * 100))).toBeNull();
    expect(spectrum([5, 5, 5, 5]).dominantPeriod).toBeNull();
  });
});

describe("copula", () => {
  const rows: FeatureRow[] = Array.from({ length: 30 }, (_, i) => ({ quantity: 10 + i, discountPct: 100 + i * 20 + (i % 3), unitPrice: 500 + ((i * 7) % 11), taxRate: 2100, feeRatio: 100 + ((i * 5) % 13) }));
  const at = (quantity: number, discountPct: number): FeatureRow => ({ quantity, discountPct, unitPrice: 505, taxRate: 2100, feeRatio: 106 });
  it("flags a combination whose parts are each ordinary", () => {
    const odd = copulaScore(rows, at(34, 205))!;
    expect(odd.jointAnomaly).toBe(true);
    expect(odd.pair?.sort()).toEqual(["discountPct", "quantity"]);
    expect(copulaScore(rows, at(34, 581))!.jointAnomaly).toBe(false);
  });
  it("handles too little data, constant features and perfect correlation", () => {
    expect(copulaScore(rows.slice(0, 7), at(1, 1))).toBeNull();
    const flat = Array(10).fill(rows[0]);
    expect(copulaScore(flat, rows[0])).toMatchObject({ score: 0, brokeConstant: [] });
    expect(copulaScore(flat, { ...rows[0], taxRate: 900 })!.brokeConstant).toEqual(["taxRate"]);
    const twin = rows.map((r) => ({ ...r, unitPrice: r.quantity, discountPct: r.quantity }));
    expect(Number.isFinite(copulaScore(twin, twin[3])!.distance)).toBe(true);
  });
});

describe("dispute game", () => {
  it("never expects more than the claim, and drops trivial claims", () => {
    const p = disputeStrategy({ claimCents: 100_000, winProb: 0.8, paid: false });
    for (const s of p.strategies) { expect(s.netCents).toBeLessThanOrEqual(100_000); expect(Number.isInteger(s.netCents)).toBe(true); expect([...s.curve].sort((a, b) => a - b)).toEqual(s.curve); }
    expect(p.best).not.toBe("none");
    expect(p.escalatedNetCents).toBeGreaterThanOrEqual(p.strategies[0].netCents);
    expect(disputeStrategy({ claimCents: 100, winProb: 0.4, paid: true }).best).toBe("none");
    expect(disputeStrategy({ claimCents: 0, winProb: 0, paid: true }).strategies.every((s) => s.netCents === 0)).toBe(true);
  });
  it("rewards a stronger case and a larger claim", () => {
    const net = (claimCents: number, winProb: number) => disputeStrategy({ claimCents, winProb, paid: true }).strategies[0].netCents;
    expect(net(50_000, 0.8)).toBeGreaterThan(net(50_000, 0.4));
    expect(net(90_000, 0.6)).toBeGreaterThan(net(50_000, 0.6));
  });
  it("waits for a statement when the claim is doubtful and costly to push", () => {
    const p = disputeStrategy({ claimCents: 2_500, winProb: 0.4, paid: false, awaitingStatement: true });
    expect(p.best).toBe("wait");
  });
});

describe("network", () => {
  it("links the same fee across vendors without adding currencies", () => {
    const s = createSeedState();
    const base = s.invoices[0];
    const withFee = (id: string, vendorName: string, currency = "EUR") => ({ ...base, id, vendorName, currency, lineItems: [{ id: `${id}f`, description: "Admin levy", quantity: "1", unitPrice: "9.99", total: "9.99", kind: "fee" as const }] });
    const n = buildNetwork([withFee("a", "Alpha"), withFee("b", "Beta"), withFee("c", "Gamma", "USD")]);
    expect(n.leaks.find((l) => l.kind === "shared_fee")).toMatchObject({ currency: "EUR", cents: 1998, vendors: ["Alpha", "Beta"] });
    expect(n.nodes.reduce((a, x) => a + x.centrality, 0)).toBeCloseTo(1, 6);
    expect(buildNetwork([]).nodes).toEqual([]);
  });
});

describe("audit proofs", () => {
  const state = createSeedState();
  const id = "inv-northwind-7";
  const day = today();
  const receipt = buildReceipt(state, id, day)!;
  const findingId = auditAll(state)[id].findings[0].id;
  it("uses real SHA-256 and a Merkle path that reaches the root", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    for (const n of [1, 2, 5, 8]) { const h = Array.from({ length: n }, (_, i) => sha256Hex(String(i))); h.forEach((x, i) => expect(followPath(x, merklePath(h, i))).toBe(merkleRoot(h))); }
    expect(followPath(receipt.invoiceLeaf, receipt.invoicePath)).toBe(receipt.root);
    expect(auditLeaves(state).length).toBeGreaterThan(state.invoices.length);
  });
  it("replays identically, and reports edits to data, decisions or the receipt", () => {
    expect(buildReceipt(structuredClone(state), id, day)).toEqual(receipt);
    expect(verifyReceipt(JSON.parse(JSON.stringify(receipt)), state)).toEqual({ ok: true, problems: [] });
    const edited = structuredClone(state);
    edited.invoices.find((i) => i.id === id)!.total = "1.00";
    expect(verifyReceipt(receipt, edited).problems).toContain("The invoice figures changed.");
    expect(verifyReceipt(receipt, { ...state, decisions: { ...state.decisions, [findingId]: "dismissed" } }).problems).toContain(`Decision changed: ${findingId}`);
    expect(verifyReceipt({ ...receipt, root: "0".repeat(64) }, state).ok).toBe(false);
    expect(verifyReceipt(null, state).ok).toBe(false);
    expect(verifyReceipt(receipt, { ...state, invoices: [] }).ok).toBe(false);
  });
});

describe("red team", () => {
  it("reports each attack, deterministically, without touching the data", () => {
    const state = createSeedState();
    const inv = state.invoices.find((i) => i.id === "inv-northwind-7")!;
    const before = JSON.stringify(state);
    const ctx = { today: today(), invoices: state.invoices, contractRates: state.contractRates, config: configFromSettings(state.settings) };
    const rows = redTeam(inv, ctx);
    expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining(["split", "disguise", "tax-hop", "penny"]));
    expect(rows.find((r) => r.id === "tax-hop")!.caughtBy).toContain("tax");
    expect(rows.every((r) => r.injectedCents > 0)).toBe(true);
    expect(redTeam(inv, ctx)).toEqual(rows);
    expect(JSON.stringify(state)).toBe(before);
  });
});
