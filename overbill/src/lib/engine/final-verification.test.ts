import { describe, expect, it } from "vitest";
import type { Invoice } from "../types";
import { guardRateJump, normalizedChangeBps, unitBasis, compareBasis } from "./basis";
import { hamilton, ScaledSum } from "./alloc";
import { billEvents, driftByVendor, lineResidual } from "./drift";
import { fxSettlement } from "./fx-settlement";
import { fromMinor } from "./minor";
import { reconcilePayout } from "./payout";
import { fourWay } from "./residuals";
import { totalProof } from "./total-proof";
import { checkDigest, verificationDigest } from "./verify-digest";
import { sha256Hex } from "../state-ledger";

// Deterministic PRNG: a failure names its seed and can be replayed.
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const big = (r: () => number, digits: number) => { let s = ""; for (let i = 0; i < digits; i++) s += int(r, 0, 9); return BigInt(s); };
const CUR: [string, number][] = [["EUR", 2], ["JPY", 0], ["BHD", 3], ["USD", 2]];

function bill(r: () => number, n: number, o: Partial<Invoice> = {}): Invoice {
  const [currency, dp] = CUR[int(r, 0, 3)], rate = [0, 6, 9, 21][int(r, 0, 3)];
  const lines = Array.from({ length: int(r, 1, 6) }, (_, i) => {
    const qty = int(r, 1, 40), unit = (1 + r() * 300).toFixed(dp + int(r, 0, 2)), exactTotal = qty * Number(unit);
    return { id: `l${i}`, description: `Item ${i}`, quantity: String(qty), unitPrice: unit, total: exactTotal.toFixed(dp), kind: "item" as const, taxRate: String(rate) };
  });
  const sub = lines.reduce((a, l) => a + Number(l.total), 0), tax = (sub * rate) / 100;
  return {
    id: `p-${n}`, vendorId: "v", vendorName: "Prop Co", number: `P-${n}`, date: "2026-06-01", dueDate: "2026-07-01", currency, lineItems: lines,
    subtotal: sub.toFixed(dp), discounts: "0", fees: "0", taxAmount: tax.toFixed(dp), taxRate: String(rate), total: (sub + tax).toFixed(dp),
    paymentStatus: "unpaid", source: "upload", createdAt: 1000 + n, ...o,
  } as Invoice;
}

describe("Hamilton allocation (property)", () => {
  it("shares add up to the total exactly, carry its sign, and stay within one unit of the exact quota", () => {
    const r = rng(11);
    for (let t = 0; t < 600; t++) {
      const n = int(r, 1, 12), w = Array.from({ length: n }, () => (r() < 0.2 ? BigInt(0) : big(r, int(r, 1, 15)) * (r() < 0.3 ? BigInt(-1) : BigInt(1))));
      const total = big(r, int(r, 0, 14)) * (r() < 0.5 ? BigInt(-1) : BigInt(1)), sum = w.reduce((a, b) => a + (b < 0 ? -b : b), BigInt(0));
      const s = hamilton(total, w);
      if (total === BigInt(0)) { expect(s).toEqual(w.map(() => BigInt(0))); continue; }
      if (sum === BigInt(0)) { expect(s).toBeNull(); continue; }
      expect(s, `seed 11 case ${t}`).not.toBeNull();
      expect(s!.reduce((a, b) => a + b, BigInt(0))).toBe(total);
      s!.forEach((x, i) => {
        const aw = w[i] < 0 ? -w[i] : w[i], mag = total < 0 ? -total : total;
        expect(total < 0 ? x <= BigInt(0) : x >= BigInt(0)).toBe(true);
        const ax = x < 0 ? -x : x, diff = ax * sum - mag * aw; // |share − quota| < 1  ⇔  |share·Σw − total·w| < Σw
        expect((diff < 0 ? -diff : diff) < sum).toBe(true);
        if (aw === BigInt(0)) expect(x).toBe(BigInt(0));
      });
      expect(hamilton(total, w)).toEqual(s); // same input, same answer
    }
  });
  it("any ordering of the weights still adds up to the total", () => {
    const r = rng(12);
    for (let t = 0; t < 200; t++) {
      const w = Array.from({ length: int(r, 2, 9) }, () => big(r, int(r, 1, 6))), total = big(r, int(r, 1, 9));
      const a = hamilton(total, w)!, b = hamilton(total, [...w].reverse())!;
      expect(a.reduce((x, y) => x + y, BigInt(0))).toBe(total);
      expect(b.reduce((x, y) => x + y, BigInt(0))).toBe(total);
    }
  });
});

describe("exact accumulation (property)", () => {
  it("ScaledSum gives the same minor total whatever order the products arrive in", () => {
    const r = rng(21);
    for (let t = 0; t < 300; t++) {
      const pairs = Array.from({ length: int(r, 1, 10) }, () => [`${int(r, 0, 999)}.${String(int(r, 0, 9999)).padStart(4, "0")}`, `${int(r, 1, 60)}.${int(r, 0, 99)}`] as const);
      const fwd = new ScaledSum(), rev = new ScaledSum();
      for (const [a, b] of pairs) fwd.addProduct(a, b);
      for (const [a, b] of [...pairs].reverse()) rev.addProduct(a, b);
      expect(fwd.toMinor("EUR")).toBe(rev.toMinor("EUR"));
    }
  });
});

describe("balance conservation (property)", () => {
  it("the named causes of a bill's gap add up to the gap, to the minor unit, even when the bill is wrong", () => {
    const r = rng(31);
    let proofs = 0, fours = 0;
    for (let t = 0; t < 400; t++) {
      const b = bill(r, t), cur = b.currency, dp = CUR.find((c) => c[0] === cur)![1];
      const bump = (v: string, k: number) => (Number(v) + k * 10 ** -dp).toFixed(dp);
      const broken: Invoice = r() < 0.5 ? b : { ...b, total: bump(b.total, int(r, -50, 50)), taxAmount: bump(b.taxAmount, int(r, -5, 5)), lineItems: b.lineItems.map((l, i) => (i === 0 ? { ...l, total: bump(l.total, int(r, -9, 9)) } : l)) };
      const p = totalProof(broken);
      if (!p) continue;
      proofs++;
      const parts = p.steps.reduce((a, s) => a + BigInt(s.amount.replace(".", "") || "0"), BigInt(0)), gap = BigInt(p.gap.replace(".", ""));
      expect(parts, `seed 31 case ${t} ${cur}`).toBe(gap);
      const f = fourWay(broken);
      if (f) {
        fours++;
        const sum = [f.line.amount, f.subtotal.amount, f.fee, f.tax.amount, f.grand.amount].reduce((a, v) => a + BigInt(v.replace(".", "")), BigInt(0));
        expect(sum, `fourWay seed 31 case ${t}`).toBe(BigInt(f.gap.replace(".", "")));
      }
    }
    expect(proofs).toBeGreaterThan(300); expect(fours).toBeGreaterThan(300);
  });
  it("a foreign bill's price effect plus its currency effect is exactly the gap, however the rates move", () => {
    const r = rng(32);
    for (let t = 0; t < 300; t++) {
      const billed = `${int(r, 1, 99999)}.${String(int(r, 0, 99)).padStart(2, "0")}`, expected = `${int(r, 1, 99999)}.${String(int(r, 0, 99)).padStart(2, "0")}`;
      const rate = (0.2 + r() * 3).toFixed(int(r, 2, 6)), settled = (0.2 + r() * 3).toFixed(int(r, 2, 6));
      const s = fxSettlement({ currency: "USD", total: billed, fx: { to: "EUR", rate, date: "2026-01-01", settledRate: settled, settledDate: "2026-01-09" } }, { expected });
      const c = (v: string) => BigInt(v.replace(".", ""));
      expect(c(s!.priceEffect) + c(s!.fxEffect), `case ${t}`).toBe(c(s!.totalGap));
    }
  });
  it("a batch payout is shared over its invoices without losing or inventing a cent", () => {
    const r = rng(33);
    for (let t = 0; t < 300; t++) {
      const inv = Array.from({ length: int(r, 1, 8) }, (_, i) => ({ id: `i${i}`, amount: `${int(r, 1, 5000)}.${String(int(r, 0, 99)).padStart(2, "0")}` }));
      const fee = r() < 0.5 ? `${int(r, 0, 40)}.${String(int(r, 0, 99)).padStart(2, "0")}` : "0.00", due = inv.reduce((a, i) => a + BigInt(i.amount.replace(".", "")), BigInt(0));
      const payout = fromMinor(due + BigInt(int(r, -300, 300)), "EUR");
      const res = reconcilePayout({ currency: "EUR", payout, invoices: inv, deductions: [{ label: "fee", amount: fee }] });
      const settled = res.allocations.reduce((a, x) => a + BigInt(x.settled.replace(".", "")), BigInt(0));
      expect(settled, `case ${t}`).toBe(BigInt(payout.replace(".", "")) + BigInt(fee.replace(".", "")));
      expect(res.allocations.reduce((a, x) => a + BigInt(x.share.replace(".", "")), BigInt(0))).toBe(BigInt(res.gap.replace(".", "")));
    }
  });
});

describe("replay determinism (property)", () => {
  it("the same bill gives the same digest on every run and with its keys in any order", () => {
    const r = rng(41);
    for (let t = 0; t < 120; t++) {
      const b = bill(r, t), d = verificationDigest(b);
      const shuffled = Object.fromEntries(Object.entries(b).reverse()) as Invoice;
      expect(verificationDigest(shuffled)).toEqual(d);
      expect(verificationDigest(structuredClone(b))).toEqual(d);
      expect(checkDigest(b, d)).toEqual({ intact: true, reproduced: true, changed: [] });
    }
  });
  it("one changed cent changes the digest and names the parts that moved; an edited record is not intact", () => {
    const r = rng(42);
    for (let t = 0; t < 60; t++) {
      const b = bill(r, t), d = verificationDigest(b), l0 = b.lineItems[0];
      const dp = CUR.find((c) => c[0] === b.currency)![1], moved = { ...b, lineItems: [{ ...l0, total: (Number(l0.total) + 10 ** -dp).toFixed(dp) }, ...b.lineItems.slice(1)] };
      const c = checkDigest(moved, d);
      expect(c.reproduced).toBe(false); expect(c.intact).toBe(true); expect(c.changed).toContain("bill"); expect(c.changed).toContain("lines");
      const forged = { ...d, parts: { ...d.parts, total: sha256Hex("x") } };
      expect(checkDigest(b, forged).intact).toBe(false);
    }
  });
  it("a record with missing parts is never reported intact", () => {
    const b = bill(rng(1), 1);
    expect(checkDigest(b, { version: 1, parts: {}, root: "" } as never).intact).toBe(false);
    expect(checkDigest(b, null as never).reproduced).toBe(false);
  });
});

describe("directional drift across bills", () => {
  const line = (id: string, total: string) => ({ id, description: "Metered use", quantity: "3", unitPrice: "0.3333", total, kind: "item" as const });
  const mk = (i: number, total: string, cur = "EUR", vendor = "Rounder BV"): Invoice => ({ ...bill(rng(i), i), id: `d${i}`, vendorName: vendor, currency: cur, lineItems: [line("a", total), line("b", total), line("c", total)] });
  it("reports vendor-favouring rounding that repeats over several bills", () => {
    const bills = [1, 2, 3, 4].map((i) => mk(i, "1.00")); // 3 × 0.3333 = 0.9999, billed 1.00: up every time
    const [d] = driftByVendor(bills);
    expect(d.verdict).toBe("systematic_bias"); expect(d.favours).toBe("vendor"); expect(d.up).toBe(12); expect(d.down).toBe(0); expect(d.bills).toBe(4);
    expect(d.exactNet).toBe("0.0012");
  });
  it("calls balanced rounding rounding, and one lopsided bill is not drift across bills", () => {
    expect(driftByVendor([1, 2, 3, 4].map((i) => mk(i, i % 2 ? "1.00" : "0.99")))[0].verdict).toBe("rounding");
    const [one] = driftByVendor([mk(1, "1.00"), mk(2, "0.9999")]);
    expect(one.verdict).toBe("rounding");
  });
  it("is the same for any bill order, and never pools two currencies or two vendors", () => {
    const bills = [1, 2, 3].map((i) => mk(i, "1.00"));
    expect(driftByVendor([...bills].reverse())).toEqual(driftByVendor(bills));
    const split = driftByVendor([...bills, mk(9, "1.00", "USD"), mk(10, "1.00", "EUR", "Other Ltd")]);
    expect(split).toHaveLength(3);
  });
  it("leaves real differences to the arithmetic check, and reads junk as no event", () => {
    expect(billEvents({ currency: "EUR", lineItems: [{ ...line("a", "1.20"), quantity: "3", unitPrice: "0.3333" }] })).toEqual([]);
    expect(lineResidual({ quantity: "1e3", unitPrice: "1", total: "1" })).toBeNull();
    expect(lineResidual({ quantity: "3", unitPrice: "0.3333", total: "1.00" })).toBe(BigInt(100000000));
  });
});

describe("unit and currency basis", () => {
  it("reads sizes exactly and compares like with like", () => {
    expect(compareBasis("Coffee per kg", "Coffee per 1000 g").kind).toBe("same");
    expect(compareBasis("Eggs, dozen", "Eggs 12 pcs").kind).toBe("same");
    expect(compareBasis("Water 5 L", "Water 20 L").kind).toBe("scaled");
    expect(compareBasis("Hosting per month", "Hosting per day").kind).toBe("changed");
    expect(compareBasis("Cola 24 x 330 ml", "Cola 6 x 330ml").kind).toBe("scaled");
    expect(compareBasis("Widget", "Widget").kind).toBe("unknown");
    expect(unitBasis("Annual licence")?.dim).toBe("period");
  });
  it("blocks a rate-jump comparison across a changed unit, currency or exchange rate", () => {
    const side = (description: string, currency = "EUR", fx?: { to: "EUR"; rate: string }) => ({ description, currency, fx });
    expect(guardRateJump(side("Paper 500 sheets"), side("Paper 500 sheets")).allow).toBe(true);
    expect(guardRateJump(side("Paper per ream"), side("Paper per case of 10")).allow).toBe(true); // nothing states a size on one side: not blocked
    expect(guardRateJump(side("Oil 5 L"), side("Oil 20 L"))).toMatchObject({ allow: false, reason: "unit" });
    expect(guardRateJump(side("Oil"), side("Oil", "USD"))).toMatchObject({ allow: false, reason: "currency" });
    expect(guardRateJump(side("Oil", "USD", { to: "EUR", rate: "0.91" }), side("Oil", "USD", { to: "EUR", rate: "0.93" }))).toMatchObject({ allow: false, reason: "fx" });
  });
  it("a price that looks 4× higher per pack is flat per litre", () => {
    expect(normalizedChangeBps("10.00", unitBasis("Oil 5 L"), "40.00", unitBasis("Oil 20 L"))).toBe(BigInt(0));
    expect(normalizedChangeBps("10.00", unitBasis("Oil 5 L"), "44.00", unitBasis("Oil 20 L"))).toBe(BigInt(1000));
    expect(normalizedChangeBps("0", null, "1", null)).toBeNull();
  });
});
