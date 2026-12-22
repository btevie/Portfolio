import { describe, expect, it } from "vitest";
import { verifyProof, buildProof } from "@/quant/frontier5/tariffProof";
import { createSeedState } from "./seed";
import { parseStoredState } from "./validate-state";

const proof = buildProof("tariff-lines", 300, { usage: [], fees: [{ id: "f", bandBps: 0, ranges: [[0, 200]] }] })!;
const load = (tariffProof: unknown) => {
  const s = createSeedState();
  s.recovery = [{ id: "rec-1", vendorId: "v", vendorName: "V", title: "T", amount: "1.00", currency: "EUR", status: "flagged", notes: "", createdAt: "2026-10-01", updatedAt: "2026-10-01", tariffProof: tariffProof as never }];
  return parseStoredState(JSON.stringify(s))!.state.recovery[0];
};

describe("proof kept on a dispute record", () => {
  it("survives a save and load", () => { const r = load(proof); expect(r.tariffProof).toEqual(proof); expect(verifyProof(r.tariffProof)).toBe(true); });
  it("drops an edited proof and keeps the case", () => { const r = load({ ...proof, residualCents: 0 }); expect(r.id).toBe("rec-1"); expect(r.tariffProof).toBeUndefined(); });
});
