import type { AppState, ISODate } from "../types";
import type { ReconFinding } from "./common";
import { disputeWindows, lateFeeInDispute, washCredits } from "./guards";
import { holdStatus, recoverySnapshot, type HoldStatus, type RateHold } from "./hold";
import { proposeGroups, type GroupProposal, type StatementLink } from "./grouping";
import { proposeNearMatches, type NearMatch } from "./near-match";
import { lineHeaderOffset } from "./line-header";
import { rateScheduleDrift, scheduleIssues, type RateRule } from "./rate-schedule";
import { quoteDrift, reconcileStatement, type Quote, type Statement } from "./reconcile";
import { billingWindow, unitScale } from "./scale";
import { payeeRisk } from "./payee-risk";
import { adversarialChecks } from "./adversarial-checks";
import { conservationFindings } from "./conservation";
import { regimeFindings } from "./regimes";
import { coMovementFindings } from "./co-movement";
import { continuityChecks } from "./continuity";
import { compoundLateRisk, unclearedPayments } from "./late-proof";
import { staleAndVagueChecks, type PurchaseOrder } from "./stale";
import { statementsIntegrity } from "./statement-integrity";
import { unmatchedPayments } from "./unmatched-payments";

export interface ReconInput { state: Pick<AppState, "invoices" | "recovery"> & Partial<Pick<AppState, "vendors" | "credits" | "ap">>; quotes: Quote[]; statements: Statement[]; holds: RateHold[]; today: ISODate; rates?: RateRule[]; links?: StatementLink[]; rejected?: string[]; pos?: PurchaseOrder[] }
/** Everything the built-in sample set adds to the recon store starts with this, so it can be removed without touching anything of yours. */
export const SAMPLE_PREFIX = "sample:";
const RANK = { high: 0, medium: 1, low: 2 } as const;

/** Every reconciliation, guard, scale and rate-hold check in one pass. Pure: the same input always gives the same findings, most serious first. */
export function runRecon({ state, quotes, statements: allStatements, holds, today, rates: allRates = [], links: allLinks = [], rejected = [], pos = [] }: ReconInput) {
  const f: ReconFinding[] = [];
  // Sample rows whose sample bills are gone (removed from Settings) must not report anything.
  const live = (vendorId: string, id: string) => !id.startsWith(SAMPLE_PREFIX) || state.invoices.some((i) => i.vendorId === vendorId);
  const statements = allStatements.filter((s) => live(s.vendorId, s.id)), rates = allRates.filter((r) => live(r.vendorId, r.id));
  const stIds = new Set(statements.map((s) => s.id)), links = allLinks.filter((l) => stIds.has(l.statementId));
  const windows = disputeWindows(state.recovery);
  for (const inv of state.invoices) { if (inv.voided) continue; f.push(...quoteDrift(inv, quotes), ...lateFeeInDispute(inv, windows), ...rateScheduleDrift(inv, rates), ...staleAndVagueChecks(inv, { pos }));
  }
  // Saved statements overlap. The same fact from a second statement is not a second amount.
  const stated = new Set<string>();
  for (const s of statements) {
    const mine = reconcileStatement(s, state.invoices, links);
    const fact = (x: ReconFinding) => [x.kind, x.vendorId, x.currency, x.invoiceId ?? `${x.date}|${x.evidence[0]?.replace(/^Statement ".*": /, "")}` /* date, reference, text and amount, without the statement's name */, x.expected, x.actual, x.amount].join("|");
    f.push(...mine.filter((x) => !stated.has(fact(x))));
    for (const x of mine) stated.add(fact(x));
  }
  f.push(...statementsIntegrity(statements, state.invoices, { missing: false }), ...unmatchedPayments(statements, state.invoices), ...payeeRisk(state.invoices, today), ...unclearedPayments(state.invoices, today));
  f.push(...washCredits(state.invoices), ...unitScale(state.invoices), ...billingWindow(state.invoices), ...lineHeaderOffset(state.invoices), ...adversarialChecks(state, statements, today), ...continuityChecks(state, statements));
  f.push(...conservationFindings(state.invoices), ...regimeFindings(state.invoices, state.vendors), ...coMovementFindings(state.invoices));
  const proposals: GroupProposal[] = statements.flatMap((s) => proposeGroups(s, state.invoices, links, rejected));
  const nearMatches: NearMatch[] = statements.flatMap((s) => proposeNearMatches(s, state.invoices, links, rejected));
  const hs: HoldStatus[] = holds.map((h) => holdStatus(h, state.invoices, today));
  for (const h of hs) f.push(...h.breaches);
  const seen = new Set<string>(), findings = compoundLateRisk(f, state.invoices).filter((x) => !seen.has(x.id) && !!seen.add(x.id)).sort((a, b) => RANK[a.severity] - RANK[b.severity] || Number(b.amount) - Number(a.amount) || b.date.localeCompare(a.date));
  return { findings, holds: hs, snapshot: recoverySnapshot(state.recovery, hs), proposals, nearMatches, scheduleIssues: scheduleIssues(rates) };
}
export * from "./common";
export { proposeGroups, groupId, subsetSums } from "./grouping";
export type { GroupProposal, StatementLink } from "./grouping";
export { activeRate, rateScheduleDrift, scheduleIssues } from "./rate-schedule";
export type { RateRule, ScheduleIssue } from "./rate-schedule";
export { lineHeaderOffset } from "./line-header";
export { proposeNearMatches, linkFor, nearMatchText } from "./near-match";
export type { NearMatch } from "./near-match";
export { statementIntegrity, statementsIntegrity, movement } from "./statement-integrity";
export { payeeRisk, hasPoReference, isRoundTotal, medianMinor } from "./payee-risk";
export { unmatchedPayments, openMinor } from "./unmatched-payments";
export * from "./stale";
