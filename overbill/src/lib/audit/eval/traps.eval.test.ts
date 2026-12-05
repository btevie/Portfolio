/**
 * Ground-truth eval for the billing-trap description matcher.
 *
 * Scores `detectBillingTraps` over every line of the labelled `training/val-1k.jsonl` records and reports per-code precision / recall / F1
 * and the false-positive rate on clean invoices. The corpus is SYNTHETIC (template-generated, with OCR-style typos), so it measures
 * regression and typo robustness, not real-world accuracy. A per-code ratchet fails CI when a code gets worse than `traps.baseline.json`.
 * Update the baseline deliberately: `UPDATE_EVAL_BASELINE=1 npx vitest run src/lib/audit/eval`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BILLING_TRAP_RULES, detectBillingTraps } from "../billing-traps";

interface Row { codes: Set<string>; clean: boolean; descs: string[] }

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const BASELINE = path.join(import.meta.dirname, "traps.baseline.json");

function load(file: string): Row[] {
  return readFileSync(path.join(ROOT, "training", file), "utf8").trim().split("\n").map((line) => {
    const m = JSON.parse(line).messages;
    const input = JSON.parse(m[1].content);
    const out = JSON.parse(m[2].content);
    return { codes: new Set<string>(out.findings.map((f: { code: string }) => f.code)), clean: !!out.clean, descs: input.lines.map((l: { desc: string }) => l.desc) };
  });
}

export function score(rows: Row[]) {
  const matcherCodes = new Set(BILLING_TRAP_RULES.map((r) => r.code));
  const stat = new Map<string, { tp: number; fp: number; fn: number }>();
  const get = (c: string) => stat.get(c) ?? stat.set(c, { tp: 0, fp: 0, fn: 0 }).get(c)!;
  let cleanRows = 0, cleanFlagged = 0;
  for (const r of rows) {
    const predicted = new Set(r.descs.flatMap((d) => detectBillingTraps(d).map((m) => m.code)));
    for (const c of predicted) { if (r.codes.has(c)) get(c).tp++; else get(c).fp++; }
    // Only codes this matcher can see from a description alone count as misses; math/VAT/drift/zombie codes need structured context.
    for (const c of r.codes) if (matcherCodes.has(c) && !predicted.has(c)) get(c).fn++;
    if (r.clean) { cleanRows++; if (predicted.size) cleanFlagged++; }
  }
  const perCode: Record<string, { precision: number; recall: number; f1: number; support: number }> = {};
  for (const [c, s] of [...stat].sort(([a], [b]) => a.localeCompare(b))) {
    const precision = s.tp + s.fp ? s.tp / (s.tp + s.fp) : 1;
    const recall = s.tp + s.fn ? s.tp / (s.tp + s.fn) : 1;
    perCode[c] = { precision: +precision.toFixed(4), recall: +recall.toFixed(4), f1: +(precision + recall ? (2 * precision * recall) / (precision + recall) : 0).toFixed(4), support: s.tp + s.fn };
  }
  const outOfScope = [...new Set(rows.flatMap((r) => [...r.codes]))].filter((c) => !matcherCodes.has(c)).sort();
  return { perCode, cleanFalsePositiveRate: +(cleanRows ? cleanFlagged / cleanRows : 0).toFixed(4), cleanRows, outOfScope };
}

// The corpus is 40 MB and not in Git, so a fresh clone skips this eval and says so in the test summary.
const hasCorpus = existsSync(path.join(ROOT, "training", "val-1k.jsonl"));

describe.skipIf(!hasCorpus)("billing-trap matcher vs labelled val-1k (synthetic corpus)", () => {
  const result = hasCorpus ? score(load("val-1k.jsonl")) : (undefined as never);
  if (hasCorpus) console.table(result.perCode);
  if (hasCorpus) console.log(`clean-invoice false-positive rate: ${result.cleanFalsePositiveRate} over ${result.cleanRows} clean rows; codes needing structured context (not scored): ${result.outOfScope.join(", ")}`);

  it("ratchets per-code precision/recall and the clean false-positive rate", () => {
    if (process.env.UPDATE_EVAL_BASELINE) writeFileSync(BASELINE, JSON.stringify(result, null, 2) + "\n");
    const base = JSON.parse(readFileSync(BASELINE, "utf8")) as typeof result;
    for (const [code, b] of Object.entries(base.perCode)) {
      if (b.support === 0) continue; // never labelled in this corpus: precision is meaningless
      const now = result.perCode[code];
      expect(now, `${code} disappeared from the eval`).toBeDefined();
      expect(now.precision, `${code} precision`).toBeGreaterThanOrEqual(b.precision - 0.005);
      expect(now.recall, `${code} recall`).toBeGreaterThanOrEqual(b.recall - 0.005);
    }
    expect(result.cleanFalsePositiveRate).toBeLessThanOrEqual(base.cleanFalsePositiveRate + 0.005);
  });
});
