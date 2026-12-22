/**
 * Level 20: the app's real detectors against planted anomalies. A detector is scored on its own anomaly's planted cases, and its
 * false alarms are counted on that anomaly's clean cases plus the seasonal controls. The bills are synthetic: these figures show
 * where detection is weak and guard against regressions; they are not real-world accuracy.
 */
import { describe, expect, it } from "vitest";
import { auditInvoice } from "@/lib/audit/engine";
import { drift, topology } from "@/quant/frontier";
import { auditLevels, verdicts } from "@/quant/levels";
import type { AuditFinding } from "@/lib/types";
import { ANOMALIES, makeSuite, type Anomaly, type Case } from "./synthetic";

interface Signals { findings: AuditFinding[]; levels: string[]; drifted: boolean; split: boolean }
const read = (c: Case): Signals => ({
  findings: auditInvoice(c.target, c.context).findings.filter((f) => !f.informational),
  levels: verdicts(auditLevels(c.target, c.all), String, String).map((v) => v.id),
  drifted: !!drift(c.target, c.all)?.drifted,
  split: !!topology(c.target, c.all, c.limit).split,
});

const rule = (id: string) => (s: Signals) => s.findings.some((f) => f.ruleId === id);
/** The signal that is meant to catch each anomaly. */
const PRIMARY: Record<Anomaly, [string, (s: Signals) => boolean]> = {
  cycle_28_day: ["audit: dates", rule("dates")],
  fee_creep: ["audit: CUSUM", (s) => s.findings.some((f) => f.id.includes("cusum-regime-shift"))],
  split_charge: ["topology: split under limit", (s) => s.split],
  merchant_alias: ["audit: duplicate", rule("duplicate_invoice")],
  composition_shift: ["Wasserstein drift", (s) => s.drifted],
};
/** Other signals that could reasonably be expected to see the same thing: reported, not held to a floor. */
const SECONDARY: [Anomaly, string, (s: Signals) => boolean][] = [
  ["fee_creep", "level 9 creep verdict", (s) => s.levels.includes("creep")],
  ["split_charge", "audit: duplicate", rule("duplicate_invoice")],
  ["composition_shift", "audit: anything", (s) => s.findings.length > 0],
];
const SEASONAL: [string, (s: Signals) => boolean][] = [
  ["audit: any finding", (s) => s.findings.length > 0],
  ...["creep", "regime", "above", "shock", "rise"].map((id): [string, (s: Signals) => boolean] => [`level verdict: ${id}`, (s) => s.levels.includes(id)]),
  ["Wasserstein drift", (s) => s.drifted],
];

const run = () => makeSuite(40).map((c) => ({ c, s: read(c) }));
const cases = run();

function score(kind: Anomaly, fires: (s: Signals) => boolean) {
  const pos = cases.filter((x) => x.c.kind === kind && x.c.planted);
  const neg = cases.filter((x) => (x.c.kind === kind || x.c.kind === "seasonal") && !x.c.planted);
  const tp = pos.filter((x) => fires(x.s)).length, fp = neg.filter((x) => fires(x.s)).length;
  return { tp, fn: pos.length - tp, fp, tn: neg.length - fp, precision: tp + fp ? tp / (tp + fp) : null, recall: tp / pos.length, fdr: tp + fp ? fp / (tp + fp) : null };
}

/** Measured on 2026-12-22. Raise when detection improves; a change that breaks one made detection worse. */
const FLOORS: Record<Anomaly, { recall: number; fdr: number }> = {
  cycle_28_day: { recall: 0.95, fdr: 0.05 },
  fee_creep: { recall: 0.95, fdr: 0.05 },
  split_charge: { recall: 0.95, fdr: 0.05 },
  merchant_alias: { recall: 0.95, fdr: 0.05 },
  composition_shift: { recall: 0.95, fdr: 0.1 },
};

const pc = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);

describe("level 20: planted anomalies", () => {
  it("reports precision, recall and false discovery rate", () => {
    const rows = [...ANOMALIES.map((k) => [k, PRIMARY[k][0], PRIMARY[k][1]] as const), ...SECONDARY];
    const table = rows.map(([k, name, fires]) => { const r = score(k, fires); return `${k.padEnd(18)} ${name.padEnd(28)} TP ${r.tp} FN ${r.fn} FP ${r.fp} TN ${r.tn}  precision ${pc(r.precision)}  recall ${pc(r.recall)}  FDR ${pc(r.fdr)}`; });
    const primary = ANOMALIES.map((k) => score(k, PRIMARY[k][1]));
    const tp = primary.reduce((a, r) => a + r.tp, 0), fp = primary.reduce((a, r) => a + r.fp, 0), fn = primary.reduce((a, r) => a + r.fn, 0);
    table.push(`ALL PRIMARY        TP ${tp} FN ${fn} FP ${fp}  precision ${pc(tp / (tp + fp))}  recall ${pc(tp / (tp + fn))}  FDR ${pc(fp / (tp + fp))}`);
    const seasonal = cases.filter((x) => x.c.kind === "seasonal");
    table.push(...SEASONAL.map(([name, fires]) => `seasonal control false alarms, ${name}: ${seasonal.filter((x) => fires(x.s)).length}/${seasonal.length}`));
    console.log(table.join("\n"));
    for (const k of ANOMALIES) {
      const r = score(k, PRIMARY[k][1]);
      expect(r.recall, `${k} recall`).toBeGreaterThanOrEqual(FLOORS[k].recall);
      expect(r.fdr ?? 0, `${k} false discovery rate`).toBeLessThanOrEqual(FLOORS[k].fdr);
    }
  });
  it("keeps the level verdicts quiet on a seasonal vendor", () => {
    const seasonal = cases.filter((x) => x.c.kind === "seasonal");
    expect(seasonal.flatMap((x) => x.s.levels)).toEqual([]);
  });
  it("is reproducible", () => {
    const view = (list: typeof cases) => list.map((x) => [x.c.id, x.c.target.total, x.s.findings.length, x.s.levels.join(), x.s.drifted, x.s.split].join("|"));
    expect(view(run())).toEqual(view(cases));
  }, 180_000);
});
