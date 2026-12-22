import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ctx, invoice, line, monthly, vendor } from "./audit/eval/fixtures";
import { parseLocaleAmount } from "./extraction/locale";
import { RULE_META, auditInvoice } from "./audit/engine";
import { auditAll } from "./data/selectors";
import { createSampleState, createSeedState, type SampleKind } from "./data/seed";
import { explainFinding } from "./finding-explain";
import type { AuditFinding } from "./types";

const name = (id: string) => RULE_META.find((r) => r.id === id)?.name ?? id;
const KINDS: SampleKind[] = ["demo", "history", "clean", "duplicate", "taxerror", "dispute"];
// training/ is gitignored, so a fresh clone and CI do not have it.
const VAL = path.join(import.meta.dirname, "../../training/val-1k.jsonl");

/** Hand-built bills that trip the core checks, then 300 labelled synthetic bills from the training set that trip the pattern checks. */
function scenarios(): AuditFinding[] {
  const out: AuditFinding[] = [];
  const run = (inv: ReturnType<typeof invoice>, history: ReturnType<typeof invoice>[] = []) => out.push(...auditInvoice(inv, ctx([...history, inv], vendor)).findings);
  run(invoice({ lines: [line("Plan", "2", "50.00")], total: "999.00" }));
  run(invoice({ taxAmount: "40.00" }));
  run(invoice({ date: "2026-10-20", dueDate: "2026-10-01" }));
  const dup = invoice({ number: "D-1" }); run(invoice({ number: "D-1", id: "dup2", createdAt: 99 }), [dup]);
  run(invoice({ lines: [line("Seat", "1", "20.00"), line("Seat", "1", "20.00")] }));
  run(invoice({ lines: [line("Plan", "1", "100.00"), line("Administration fee", "1", "35.00", { kind: "fee" })] }));
  const hist = monthly(["100.00", "100.00", "100.00", "100.00", "100.00", "100.00", "140.00"]);
  run(hist[hist.length - 1], hist.slice(0, -1));
  for (const row of existsSync(VAL) ? readFileSync(VAL, "utf8").trim().split("\n").slice(0, 300) : []) {
    const input = JSON.parse(JSON.parse(row).messages[1].content) as { vendor: string; currency: string; lines: { desc: string; amount?: string; net?: string }[] };
    const lines = input.lines.map((l) => { const amt = parseLocaleAmount(l.amount ?? l.net ?? "1"); return line(l.desc, "1", amt === null ? "1.00" : String(amt), { taxRate: "0" }); });
    if (lines.length) run(invoice({ lines, vendorName: input.vendor, currency: "EUR" }));
  }
  return out;
}

function corpus(): AuditFinding[] {
  const states = [createSeedState(), ...KINDS.map((k) => createSampleState(k))];
  return [...states.flatMap((s) => Object.values(auditAll(s)).flatMap((a) => a.findings)), ...scenarios()];
}

describe("plain-English finding explanations", () => {
  const findings = corpus();
  it.skipIf(!existsSync(VAL))("covers a real spread of checks", () => {
    expect(findings.length).toBeGreaterThan(100);
    expect(new Set(findings.map((f) => f.ruleId)).size).toBeGreaterThanOrEqual(5);
  });
  it("every finding says what, how much, against what, which check and how sure, without filling any blank", () => {
    const lazy = findings.map((f) => ({ id: f.id, rule: f.ruleId, gaps: explainFinding(f, name).gaps })).filter((x) => x.gaps.length);
    expect(lazy).toEqual([]);
  });
  it("fills a blank part instead of showing nothing, and says which part", () => {
    const f = { ...findings[0], explanation: "", difference: "", expected: " ", confidenceReason: "" } as AuditFinding;
    const e = explainFinding(f, name);
    expect(e.gaps.sort()).toEqual(["confidenceReason", "difference", "expected", "explanation"]);
    for (const part of [e.plain, e.delta, e.baseline, e.rule, e.confidence.reason]) expect(part.trim().length).toBeGreaterThan(5);
  });
  it("names the level of confidence", () => {
    for (const c of ["high", "medium", "low"] as const) expect(explainFinding({ ...findings[0], confidence: c } as AuditFinding, name).confidence.level).toBe(c[0].toUpperCase() + c.slice(1));
  });
  it("is deterministic", () => { for (const f of findings.slice(0, 20)) expect(explainFinding(f, name)).toEqual(explainFinding(f, name)); });
  void auditInvoice;
});
