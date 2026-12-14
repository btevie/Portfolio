import { describe, expect, it } from "vitest";
import { actions, getSnapshotState, setRepository } from "./data/store";
import { createSampleState } from "./data/seed";
import { parseStoredState } from "./data/validate-state";

describe("store gap fixes", () => {
  it("prunes visit figures, logs requests, and keeps printed tax rates", () => {
    const s = createSampleState("duplicate");
    s.invoices[0] = { ...s.invoices[0], medical: true };
    setRepository({ load: () => ({ state: s, dropped: 0 }), save: () => true, clear: () => {} });
    const id = s.invoices[0].id;
    actions.updateMedical(id, { visit: "Stay" });
    expect(actions.setVisitStatement("Stay", "10", "")).toBeNull();
    actions.logSentRequest(id, "hold");
    expect(parseStoredState(JSON.stringify(getSnapshotState()))?.state.medicalBills?.[id].requests).toHaveLength(1);
    actions.setInvoiceTaxRate(id, "9");
    expect(getSnapshotState().invoices[0].taxRate).toBe("21");
    actions.updateMedical(id, { visit: "" });
    expect(Object.keys(getSnapshotState().medicalVisits ?? {})).toHaveLength(0);
  });
});
