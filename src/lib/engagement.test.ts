import { describe, expect, it } from "vitest";
import { auditAll } from "./data/selectors";
import { createSampleState } from "./data/seed";
import { auditHealth, caughtTotal, deltaLabel, equivalent, scanRows, triageable } from "./engagement";
import { reached } from "./milestones";
import { parseRuns, parseSnoozed } from "./prefs";
import type { AppState } from "./types";

const state = createSampleState("demo");
const audits = auditAll(state);
const findings = Object.values(audits).flatMap((a) => a.findings).filter((f) => !f.informational);

describe("engagement figures", () => {
  it("labels the exact gap", () => expect(deltaLabel({ ...findings[0], ruleId: "duplicate_line", amountAtRisk: "26.64" }, "EUR")).toMatch(/^\+.*26[.,]64.* duplicate$/));
  it("places every finding in the sweep", () => {
    for (const i of state.invoices) {
      const list = audits[i.id]?.findings.filter((f) => !f.informational) ?? [];
      const { lines, whole } = scanRows(i, list);
      expect(new Set([...lines.flatMap((r) => r.hits), ...whole].map((f) => f.id)).size).toBe(list.length);
    }
  });
  it("health rises when findings are dismissed", () => {
    const done: AppState = { ...state, decisions: Object.fromEntries(findings.map((f) => [f.id, "dismissed" as const])) };
    const after = auditHealth(done, audits);
    expect(auditHealth(state, audits).score!).toBeLessThan(100);
    expect(after).toMatchObject({ score: 100, streak: after.total, lateSurprises: 0, openFindings: 0 });
  });
  it("has no score without bills", () => expect(auditHealth({ ...state, invoices: [] }, {}).score).toBeNull());
  it("counts a confirmed finding once as caught", () => {
    const f = findings.find((x) => Number(x.amountAtRisk) > 0 && !state.recovery.some((r) => r.findingId === x.id))!;
    const cur = state.invoices.find((i) => i.id === f.invoiceId)!.currency;
    const base = caughtTotal(state, audits, cur);
    expect(caughtTotal({ ...state, decisions: { ...state.decisions, [f.id]: "confirmed" } }, audits, cur).gt(base)).toBe(true);
  });
  it("only offers equivalents the amount covers", () => {
    expect(equivalent(state, 0, "EUR")).toBeNull();
    expect(equivalent(state, 1_000_000, "EUR")).toMatch(/^≈ \d+ usual .+ bills?$/);
  });
  it("hides snoozed findings until the date", () => {
    const f = { ...findings[0], id: "x:1" };
    expect(triageable(state, f, { "x:1": "2030-01-08" }, "2030-01-01")).toBe(false);
    expect(triageable(state, f, { "x:1": "2030-01-08" }, "2030-01-08")).toBe(true);
  });
  it("adds the new milestones and survives bad stored values", () => {
    expect(reached({ checked: 0, disputed: 0, recovered: 0, currency: "EUR", caught: 5, zeroOpen: true, cleanRuns: 5 }).map((m) => m.id)).toEqual(["first-catch", "zero-open", "clean-runs-5"]);
    expect(parseSnoozed("{oops")).toEqual({});
    expect(parseRuns("")).toEqual([]);
  });
});
