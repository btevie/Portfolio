import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll, openFindings } from "./data/selectors";
import { forensicBadge, mathTrail } from "./forensic-badge";
import { backupNudgeFacts } from "../components/backup-nudge";

const state = createSeedState();
const all = openFindings(state, auditAll(state));

describe("forensic badge and math trail", () => {
  it("every real finding gets a badge or a clean null", () => { for (const f of all) { const b = forensicBadge(f); expect(b === null || b.label.length > 0).toBe(true); } });
  it("names the sigma for a statistical outlier", () => {
    expect(forensicBadge({ ...all[0], id: "x:forensic-zscore", title: "Statistical outlier (3.8σ above Acme's normal variance)" })?.label).toBe("3.8σ statistical outlier");
  });
  it("shows the two figures and the percentage change", () => {
    const t = mathTrail({ ...all[0], ruleId: "price_history", expected: "€82.00", actual: "€114.50" });
    expect(t?.usualLabel).toBe("Usual");
    expect(t?.pct).toBeCloseTo(39.63, 1);
  });
  it("a negative amount, with the minus before the currency symbol, is not charted", () => {
    expect(mathTrail({ ...all[0], ruleId: "price_history", expected: "-€5.00", actual: "€10.00" })).toBeNull();
    expect(mathTrail({ ...all[0], ruleId: "price_history", expected: "€5.00", actual: "€-10.00" })).toBeNull();
  });
  it("skips findings that are not two plain amounts", () => { expect(mathTrail({ ...all[0], ruleId: "dates" })).toBeNull(); });
});

describe("backup nudge", () => {
  it("stays quiet on demo data and appears once three real bills are saved", () => {
    expect(backupNudgeFacts(state).show).toBe(false);
    const real = (n: number) => ({ ...state, invoices: state.invoices.slice(0, n).map((i) => ({ ...i, source: "upload" as const, extraction: "text" as const })) });
    expect(backupNudgeFacts(real(1)).show).toBe(true);
    expect(backupNudgeFacts(real(0)).show).toBe(false);
  });
  it("appears for a live dispute even with one bill", () => {
    const s = { ...state, invoices: [], recovery: [{ ...state.recovery[0], source: "user" as const, status: "disputed" as const }] };
    expect(backupNudgeFacts(s).show).toBe(true);
  });
});
