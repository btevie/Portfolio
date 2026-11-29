import { describe, expect, it } from "vitest";
import { createSeedState } from "./seed";
import { auditAll, openFindings } from "./selectors";
import { buildChain } from "../tamper-log";
import { synth } from "./testref/synth";

describe("benchmark: 5k-invoice state", () => {
  it("times auditAll, openFindings and the ledger/save path", () => {
    const state = { ...createSeedState(), invoices: synth(5000, 80) };
    const t = (label: string, fn: () => void) => { const t0 = performance.now(); fn(); const ms = performance.now() - t0; console.log(`[bench] ${label}: ${ms.toFixed(0)} ms`); return ms; };
    let audits!: ReturnType<typeof auditAll>;
    const cold = t("auditAll cold (5000 invoices)", () => { audits = auditAll(state); });
    t("auditAll cached", () => auditAll(state));
    t("openFindings", () => openFindings(state, audits));
    t("ledger buildChain first", () => buildChain(state));
    const again = t("ledger buildChain (records unchanged, memoised)", () => buildChain(state));
    const edited = { ...state, invoices: [{ ...state.invoices[0], total: "1.00" }, ...state.invoices.slice(1)] };
    t("ledger buildChain (1 record changed)", () => buildChain(edited));
    t("JSON.stringify save payload", () => JSON.stringify(state));
    expect(Object.keys(audits)).toHaveLength(5000);
    expect(cold).toBeLessThan(60_000); // generous: this prints numbers, it is not a tight budget
    expect(again).toBeLessThan(cold);
  }, 120_000);
});
