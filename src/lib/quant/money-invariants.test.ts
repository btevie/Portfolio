/**
 * Property tests for money: random but seeded inputs, and rules that must hold for every one of them. A failure prints the seed and the
 * input, so it can be replayed. No floating point is allowed to decide a total, a split or a conversion.
 */
import { describe, expect, it } from "vitest";
import { canonicalAmount, D, round2, sum } from "../audit/money";
import { hamilton, parseExact } from "../engine/alloc";
import { fromMinor, toMinor } from "../engine/minor";
import { splitEvenly } from "../split";
import { rng } from "./stats-core";

const RUNS = 400;
const each = (name: string, fn: (r: () => number, seed: number) => void) => it(name, () => { for (let s = 1; s <= RUNS; s++) { try { fn(rng(s), s); } catch (e) { throw new Error(`seed ${s}: ${(e as Error).message}`); } } });
const amount = (r: () => number, max = 1_000_000) => (Math.floor(r() * max * 100) / 100).toFixed(2);
const nastyDecimal = (r: () => number) => { const k = Math.floor(r() * 6); return k === 0 ? "0.1" : k === 1 ? "0.30" : k === 2 ? "1234567.89" : k === 3 ? "0.005" : k === 4 ? "19.995" : amount(r); };

describe("money invariants", () => {
  each("the classic float traps stay exact", () => {
    expect(D("0.1").plus("0.2").toFixed(2)).toBe("0.30");
    expect(D("1.005").times(100).toFixed(2)).toBe("100.50");
    expect(round2(D("2.675")).toFixed(2)).toBe("2.68");
    expect(round2(D("-2.675")).toFixed(2)).toBe("-2.68");
  });
  each("a sum does not depend on the order it is added in", (r) => {
    const xs = Array.from({ length: 2 + Math.floor(r() * 30) }, () => D(nastyDecimal(r)));
    const shuffled = [...xs].sort(() => r() - 0.5);
    expect(sum(xs).toFixed(6)).toBe(sum(shuffled).toFixed(6));
  });
  each("rounding to cents is idempotent and never moves a cent figure", (r) => {
    const a = D(nastyDecimal(r));
    expect(round2(round2(a)).eq(round2(a))).toBe(true);
    const c = D(amount(r));
    expect(round2(c).eq(c)).toBe(true);
  });
  each("minor units round-trip through text for every currency digit count", (r) => {
    for (const cur of ["EUR", "USD", "JPY", "KWD"]) {
      const v = cur === "JPY" ? String(Math.floor(r() * 1e9)) : cur === "KWD" ? (Math.floor(r() * 1e9) / 1000).toFixed(3) : amount(r);
      expect(fromMinor(toMinor(v, cur), cur)).toBe(v);
    }
  });
  each("an even split adds back to the total to the cent, and no share differs from another by more than one cent", (r) => {
    const total = amount(r), n = 1 + Math.floor(r() * 12);
    const shares = splitEvenly(total, Array.from({ length: n }, (_, i) => `p${i}`));
    expect(shares).toHaveLength(n);
    expect(sum(shares.map((s) => D(s.amount))).toFixed(2)).toBe(total);
    const cents = shares.map((s) => D(s.amount).times(100).toNumber());
    expect(Math.max(...cents) - Math.min(...cents)).toBeLessThanOrEqual(1);
  });
  each("a weighted allocation adds back to the whole", (r) => {
    const whole = BigInt(Math.floor(r() * 1e7)), weights = Array.from({ length: 1 + Math.floor(r() * 8) }, () => BigInt(1 + Math.floor(r() * 1000)));
    const parts = hamilton(whole, weights)!;
    expect(parts.reduce((a, b) => a + b, BigInt(0))).toBe(whole);
  });
  each("parsing is strict: only plain decimals get through, and what does is read exactly", (r) => {
    const v = nastyDecimal(r), p = parseExact(v)!;
    expect(D(v).eq(D(p.n.toString()).div(D(10).pow(p.scale)))).toBe(true);
    for (const junk of ["1e3", "1,5", "NaN", " - 2", "", "0x10", "1..2"]) expect(parseExact(junk)).toBeNull();
    expect(canonicalAmount("not money")).toBeNull();
  });
  each("converting there and back with the same exact rate loses less than the rounding of one unit", (r) => {
    const v = D(amount(r, 10_000)), rate = D((0.5 + r() * 2).toFixed(6));
    const there = v.times(rate), back = there.div(rate);
    expect(back.minus(v).abs().lt("1e-12")).toBe(true);   // unrounded legs are exact to the working precision
    expect(round2(there).minus(there).abs().lte("0.005")).toBe(true);
  });
});
