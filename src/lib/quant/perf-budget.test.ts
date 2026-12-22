/**
 * Performance budgets. Absolute times depend on the machine, so the main check is about shape: the cost per bill must stay about flat as
 * the number of bills grows (a rise means something became quadratic). There is also a generous ceiling so a hang cannot pass.
 */
import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { auditAll } from "../data/selectors";
import { synth } from "../data/testref/synth";
import { buildChain } from "../tamper-log";

const time = (fn: () => void) => { const t = performance.now(); fn(); return performance.now() - t; };
const perBill = (n: number) => { const state = { ...createSeedState(), invoices: synth(n, Math.max(10, Math.round(n / 40))) }; const ms = time(() => auditAll(state)); return { ms, per: ms / n, state }; };

describe("performance budget", () => {
  it("audits bills in time that grows in step with their number, not faster", () => {
    perBill(200); // warm the code paths
    const small = perBill(500), large = perBill(3000);
    expect(large.per / small.per, `per-bill cost went from ${small.per.toFixed(2)} ms to ${large.per.toFixed(2)} ms`).toBeLessThan(3);
    expect(large.ms).toBeLessThan(60_000);
  }, 180_000);
  it("rebuilds the tamper ledger cheaply when nothing changed", () => {
    const { state } = perBill(2000);
    const first = time(() => buildChain(state)), again = time(() => buildChain(state));
    expect(again).toBeLessThan(Math.max(first / 2, 50));
  }, 120_000);
  it("serialises a large state within a sane ceiling", () => {
    const { state } = perBill(3000);
    expect(time(() => JSON.stringify(state))).toBeLessThan(5000);
  }, 120_000);
});
