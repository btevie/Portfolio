/** Scores the real `auditInvoice` on seeded cases with known errors. Pure; the CI test and the baseline file are built on it. */
import { auditInvoice } from "../../audit/engine";
import { D } from "../../audit/money";
import type { AuditFinding } from "../../types";
import { describeEvidence } from "../evidence";
import { rankByRecovery } from "../recovery-rank";
import { wilson, type Interval } from "../stats-core";
import { EXPECTED_RULE, KINDS, makeSuite, type Case, type Kind } from "./generate";

export interface KindScore { n: number; flagged: number; rate: number; ci: Interval }
export interface Report {
  /** Share of bills with an injected error that got the expected rule's finding. */
  recall: Record<string, KindScore>;
  /** Share of clean bills that got any real finding. Lower is better. */
  falsePositive: { clean: KindScore; volatile: KindScore };
  /** The same false alarms, counting only findings the evidence layer calls proven or supported (what a person is told to act on). */
  surfacedFalsePositive: { clean: KindScore; volatile: KindScore };
  /** Price hikes still called "supported" after the evidence layer, by vendor type. A hike hidden in a noisy vendor should be called weak, not supported. */
  surfacedHike: { steady: KindScore; noisy: KindScore };
  /** Of the bills flagged, the share that really had an error. */
  billPrecision: KindScore;
  /** Money: what the expected rule put at stake against what was really wrong (tax-inclusive where the bill adds tax). */
  dollarCapture: number;
  /** Probability that a bad bill outranks a clean one when ranked by expected recovery. 0.5 is a coin toss. */
  rankAuc: number;
  /** Price-hike recall by size of the hike. */
  hikeRecall: Record<"3-8%" | "8-15%" | "15%+", KindScore>;
  /** Per rule: how often a finding of that rule was on a bill that really had an error. Used to weigh findings by how often they are right. */
  rulePrecision: Record<string, KindScore>;
}

const real = (fs: AuditFinding[]) => fs.filter((f) => !f.informational);
const score = (flagged: number, n: number): KindScore => ({ n, flagged, rate: n ? flagged / n : 0, ci: wilson(flagged, n) });
const GROSS = new Set<Kind>(["price_hike", "unexpected_fee", "arithmetic"]);

export function evaluate(cases: Case[] = makeSuite(60)): Report {
  const recall: Record<string, { n: number; hit: number }> = {};
  const hikes = { "3-8%": { n: 0, hit: 0 }, "8-15%": { n: 0, hit: 0 }, "15%+": { n: 0, hit: 0 } };
  let cleanN = 0, cleanFp = 0, volN = 0, volFp = 0, flaggedBad = 0, flagged = 0, sCleanFp = 0, sVolFp = 0;
  const sh = { steady: { n: 0, hit: 0 }, noisy: { n: 0, hit: 0 } };
  const rule: Record<string, { fired: number; right: number }> = {};
  let captured = 0, target = 0;
  const bad: number[] = [], good: number[] = [];
  for (const c of cases) {
    const found = real(auditInvoice(c.inv, c.context).findings);
    const ev = rankByRecovery(found).reduce((a, r) => a + Number(r.expected), 0);
    const isClean = c.kind === "clean" || c.kind === "clean_volatile";
    (isClean ? good : bad).push(ev);
    if (found.length) { flagged++; if (!isClean) flaggedBad++; }
    for (const rid of new Set(found.map((f) => f.ruleId))) { const r = (rule[rid] ??= { fired: 0, right: 0 }); r.fired++; if (!isClean) r.right++; }
    const evid = describeEvidence(c.inv, c.context, found);
    const surfaced = found.some((f) => { const v = evid.get(f.id)?.verdict; return v === "proven" || v === "supported"; });
    if (c.kind === "clean") { cleanN++; if (found.length) cleanFp++; if (surfaced) sCleanFp++; continue; }
    if (c.kind === "clean_volatile") { volN++; if (found.length) volFp++; if (surfaced) sVolFp++; continue; }
    const want = EXPECTED_RULE[c.kind], hit = found.filter((f) => f.ruleId === want);
    const k = (recall[c.kind] ??= { n: 0, hit: 0 });
    k.n++; if (hit.length) k.hit++;
    if (c.kind === "price_hike" || c.kind === "price_hike_volatile") { const b2 = sh[c.kind === "price_hike" ? "steady" : "noisy"]; b2.n++; if (found.some((f) => f.ruleId === "price_history" && evid.get(f.id)?.verdict === "supported")) b2.hit++; }
    if (c.kind === "price_hike") { const share = Number(c.injected) / Number(c.inv.lineItems[0].unitPrice) * (1 + 0); const b = hikes[share < 0.08 ? "3-8%" : share < 0.15 ? "8-15%" : "15%+"]; b.n++; if (hit.length) b.hit++; }
    const t = Number(c.injected) * (GROSS.has(c.kind) ? 1.21 : 1);
    target += t; captured += Math.min(hit.reduce((a, f) => a + Number(f.amountAtRisk), 0), t);
  }
  // Rank AUC: chance a random bad bill has a higher expected recovery than a random clean one (ties count half).
  let wins = 0;
  for (const b of bad) for (const g of good) wins += b > g ? 1 : b === g ? 0.5 : 0;
  return {
    recall: Object.fromEntries(Object.entries(recall).map(([k, v]) => [k, score(v.hit, v.n)])),
    falsePositive: { clean: score(cleanFp, cleanN), volatile: score(volFp, volN) },
    surfacedFalsePositive: { clean: score(sCleanFp, cleanN), volatile: score(sVolFp, volN) },
    surfacedHike: { steady: score(sh.steady.hit, sh.steady.n), noisy: score(sh.noisy.hit, sh.noisy.n) },
    billPrecision: score(flaggedBad, flagged),
    dollarCapture: target ? captured / target : 0,
    rankAuc: bad.length && good.length ? wins / (bad.length * good.length) : 0,
    hikeRecall: Object.fromEntries(Object.entries(hikes).map(([k, v]) => [k, score(v.hit, v.n)])) as Report["hikeRecall"],
    rulePrecision: Object.fromEntries(Object.entries(rule).map(([k, v]) => [k, score(v.right, v.fired)])),
  };
}
export { KINDS };
void D;
