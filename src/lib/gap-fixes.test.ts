import { describe, expect, it } from "vitest";
import { createSampleState } from "./data/seed";
import { auditAll, findingTotals, isOpen } from "./data/selectors";
import { parseStoredState } from "./data/validate-state";
import { buildNegotiationPlaybook } from "./negotiation-intel";

describe("sample presets", () => {
  it("duplicate and tax error are flagged, and survive a save and reload", () => {
    for (const [kind, rule] of [["duplicate", "duplicate_line"], ["taxerror", "tax"], ["dispute", null]] as const) {
      const s = createSampleState(kind);
      const found = auditAll(s)[s.invoices[0].id].findings.map((f) => f.ruleId);
      if (rule) expect(found).toContain(rule); else expect(found).toEqual([]);
      expect(parseStoredState(JSON.stringify(s))?.dropped).toBe(0);
    }
  });
});

describe("near-duplicate lines", () => {
  const withLines = (a: string, b: string, qty = "1") => {
    const s = createSampleState("duplicate");
    const [x, y] = s.invoices[0].lineItems;
    s.invoices[0].lineItems = [{ ...x, description: a }, { ...y, description: b, quantity: qty }];
    return auditAll(s)[s.invoices[0].id].findings.filter((f) => f.id.includes("similar-"));
  };
  it("flags reworded and re-quantified repeats", () => {
    expect(withLines("Periodiek mondonderzoek", "Periodiek mondonderzoek", "2")).toHaveLength(1);
    expect(withLines("Periodic dental check up", "Periodic dental check up visit")).toHaveLength(1);
  });
  it("leaves lines told apart by a month, number or letter alone", () => {
    expect(withLines("Hosting plan March", "Hosting plan April")).toHaveLength(0);
    expect(withLines("Rack server unit A", "Rack server unit B")).toHaveLength(0);
  });
});

describe("resolution states", () => {
  it("resolved findings leave open totals and persist", () => {
    const s = createSampleState("duplicate");
    const inv = s.invoices[0];
    const f = auditAll(s)[inv.id].findings.find((x) => x.ruleId === "duplicate_line")!;
    s.decisions = { [f.id]: "resolved" };
    expect(isOpen(s, f)).toBe(false);
    expect(findingTotals(s, [f], inv.total).resolvedCount).toBe(1);
    expect(parseStoredState(JSON.stringify(s))?.state.decisions[f.id]).toBe("resolved");
  });
});

describe("negotiation talking points", () => {
  it("names a unit price rise from the vendor's own bills", () => {
    const s = createSampleState("history");
    const [a, b] = s.invoices;
    const line = a.lineItems[0];
    const pb = buildNegotiationPlaybook(s.vendors[0], [{ ...a, date: "2026-01-01", lineItems: [{ ...line, unitPrice: "10.00" }] }, { ...b, date: "2026-03-01", lineItems: [{ ...line, unitPrice: "12.00" }] }], "2026-04-01");
    expect(pb?.talkingPoints[0]).toContain(line.description);
  });
});
