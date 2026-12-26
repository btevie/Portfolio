/**
 * Findings about the same line (or the same money) on one bill are one question, not several. They are folded into a single card that lists every
 * signal. Two signals corroborate each other only when they are independent: a different kind of check, or a different document it was checked against.
 * Several statistical flags that all read the same price history count once, so a pile of correlated alarms cannot talk itself into certainty.
 * The money is never added up across signals (they point at the same charge): the card carries the largest amount at stake.
 */
import { D } from "../audit/money";
import { catchKind, type CatchKind } from "../catch-kinds";
import { findingsForLine } from "../engagement";
import { byImpact, refsOf, type RefKind } from "../hidden-findings";
import type { AuditFinding, Confidence, Invoice } from "../types";

export interface SignalCard {
  /** Id of the lead finding: what the card is called in the queue and what a decision on the card is recorded against. */
  id: string;
  lead: AuditFinding;
  /** Every finding on the card, lead first. */
  signals: AuditFinding[];
  /** Ids of the findings folded under the lead. A decision on the card applies to all of them. */
  alsoIds: string[];
  kinds: CatchKind[];
  refs: RefKind[];
  /** How many signals do not share a kind or a reference with another. 1 = a single line of evidence. */
  independent: number;
  /** One step up from the lead's own when two or more independent signals agree; never above high. */
  confidence: Confidence;
  amountAtRisk: string;
  /** "line:<id>", "amount:<n>" or the finding id. */
  group: string;
}

const UP: Record<Confidence, Confidence> = { low: "medium", medium: "high", high: "high" };
const PATTERN = /forensic-zscore|holt|ols-ci95|pvm-tukey|tfidf-novel|quant-|cusum|step-shift|rate-drift|regime-/;

/** The evidence family: statistical flags over one history are a single family however many there are. */
function family(f: AuditFinding): string {
  const refs = refsOf(f);
  return `${PATTERN.test(f.id) ? "pattern" : catchKind(f)}|${refs.join("+")}`;
}

export function corroborate(inv: Pick<Invoice, "lineItems">, findings: readonly AuditFinding[]): SignalCard[] {
  const real = findings.filter((f) => !f.informational);
  const groupOf = new Map<string, string>();
  for (const line of inv.lineItems) for (const f of findingsForLine(line, real)) if (!groupOf.has(f.id)) groupOf.set(f.id, `line:${line.id}`);
  for (const f of real) if (!groupOf.has(f.id)) groupOf.set(f.id, D(f.amountAtRisk).gt(0) ? `amount:${D(f.amountAtRisk).toFixed(2)}:${catchKind(f)}` : f.id);
  const buckets = new Map<string, AuditFinding[]>();
  for (const f of real) { const g = groupOf.get(f.id)!; (buckets.get(g) ?? buckets.set(g, []).get(g)!).push(f); }
  return [...buckets].map(([group, list]): SignalCard => {
    const signals = [...list].sort(byImpact), lead = signals[0];
    const independent = new Set(signals.map(family)).size;
    const biggest = signals.reduce((m, f) => (D(f.amountAtRisk).gt(m) ? D(f.amountAtRisk) : m), D(0));
    return {
      id: lead.id, lead, signals, alsoIds: signals.slice(1).map((f) => f.id), group,
      kinds: [...new Set(signals.map(catchKind))], refs: [...new Set(signals.flatMap(refsOf))] as RefKind[], independent,
      confidence: independent >= 2 ? UP[lead.confidence] : lead.confidence, amountAtRisk: biggest.toFixed(2),
    };
  }).sort((a, b) => byImpact(a.lead, b.lead));
}

/** One sentence for a card: what agrees with what. */
export function cardSentence(c: Pick<SignalCard, "signals" | "independent">): string {
  const n = c.signals.length;
  if (n === 1) return "One check flagged this.";
  return c.independent >= 2 ? `${n} checks flag this charge, and ${c.independent} of them come from different evidence.` : `${n} checks flag this charge, but they read the same evidence, so they count as one.`;
}
