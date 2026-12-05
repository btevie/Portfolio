import { describe, expect, it } from "vitest";
import { auditAll } from "./data/selectors";
import { createSampleState } from "./data/seed";
import { parseStoredState } from "./data/validate-state";
import { modelName } from "./extraction/model-name";
import { buildNegotiationPlaybook } from "./negotiation-intel";

describe("annual estimate", () => {
  const s = createSampleState("history");
  it("is hidden for a single invoice and explained once there is history", () => {
    expect(buildNegotiationPlaybook(s.vendors[0], s.invoices.slice(0, 1), "2026-12-04")!.annualizedSpend).toBeNull();
    expect(buildNegotiationPlaybook(s.vendors[0], s.invoices, "2026-12-04")!.annualizedBasis).toContain("from 7 invoices");
  });
});

describe("sample sets", () => {
  const findings = (k: "history" | "clean") => Object.values(auditAll(createSampleState(k))).flatMap((a) => a.findings.filter((f) => !f.informational));
  it("history ends in something to look at, clean has nothing", () => {
    expect(findings("history").length).toBeGreaterThan(0);
    expect(findings("clean")).toEqual([]);
  });
});

describe("saved data and settings", () => {
  it("keeps a Medical vendor on reload", () => {
    const s = createSampleState("clean");
    s.vendors[0].category = "Medical";
    expect(parseStoredState(JSON.stringify(s))!.state.vendors).toHaveLength(1);
  });
  it("accepts only plain model names", () => {
    expect(modelName("mistral:7b")).toBe("mistral:7b");
    expect(modelName("x y; rm")).toBeUndefined();
  });
});
