/**
 * How often you overrule each check. Counted on this device from the findings on screen and the decisions already saved;
 * nothing new is stored and nothing is sent anywhere. It informs which checks to switch off and never switches one off itself.
 */
import type { AuditResult } from "./audit/types";
import type { ReconFinding, ReconKind } from "./recon/common";
import type { FindingDecision, RuleId } from "./types";

export interface RuleStats { raised: number; confirmed: number; dismissed: number; resolved: number; held: number }
/** Below this many decisions a share says nothing. */
export const MIN_DECIDED = 3;

export function ruleStats(audits: Record<string, AuditResult>, decisions: Record<string, FindingDecision>): Partial<Record<RuleId, RuleStats>> {
  const out: Partial<Record<RuleId, RuleStats>> = {};
  for (const a of Object.values(audits)) for (const f of a.findings) {
    if (f.informational) continue;
    const s = (out[f.ruleId] ??= { raised: 0, confirmed: 0, dismissed: 0, resolved: 0, held: 0 });
    s.raised++;
    const d = decisions[f.id];
    if (d && d !== "open") s[d]++;
  }
  return out;
}

/** "You dismissed 3 of 5 you decided on", or "" while there is too little to go on. A hold is not a decision yet. */
export function overrideNote(s: RuleStats | undefined): string {
  if (!s) return "";
  const decided = s.confirmed + s.dismissed + s.resolved;
  return decided < MIN_DECIDED ? "" : `You dismissed ${s.dismissed} of ${decided} you decided on.`;
}

/** The reconciliation checks you have waved away, most dismissed first. */
export function reconDismissals(findings: readonly ReconFinding[], dismissed: readonly string[]): { kind: ReconKind; dismissed: number; raised: number }[] {
  const gone = new Set(dismissed), by = new Map<ReconKind, { kind: ReconKind; dismissed: number; raised: number }>();
  for (const f of findings) {
    const row = by.get(f.kind) ?? { kind: f.kind, dismissed: 0, raised: 0 };
    row.raised++;
    if (gone.has(f.id)) row.dismissed++;
    by.set(f.kind, row);
  }
  return [...by.values()].filter((r) => r.dismissed > 0).sort((a, b) => b.dismissed - a.dismissed || a.kind.localeCompare(b.kind));
}
