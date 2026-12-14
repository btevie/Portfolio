import type { AppState, ISODate } from "../types";
import type { ReconFinding } from "./common";
import { disputeWindows, lateFeeInDispute, washCredits } from "./guards";
import { holdStatus, recoverySnapshot, type HoldStatus, type RateHold } from "./hold";
import { quoteDrift, reconcileStatement, type Quote, type Statement } from "./reconcile";
import { billingWindow, unitScale } from "./scale";

export interface ReconInput { state: Pick<AppState, "invoices" | "recovery">; quotes: Quote[]; statements: Statement[]; holds: RateHold[]; today: ISODate }
const RANK = { high: 0, medium: 1, low: 2 } as const;

/** Every reconciliation, guard, scale and rate-hold check in one pass. Pure: the same input always gives the same findings, most serious first. */
export function runRecon({ state, quotes, statements, holds, today }: ReconInput) {
  const f: ReconFinding[] = [];
  const windows = disputeWindows(state.recovery);
  for (const inv of state.invoices) { f.push(...quoteDrift(inv, quotes), ...lateFeeInDispute(inv, windows)); }
  // Saved statements overlap. The same fact from a second statement is not a second amount.
  const stated = new Set<string>();
  for (const s of statements) {
    const mine = reconcileStatement(s, state.invoices);
    const fact = (x: ReconFinding) => [x.kind, x.vendorId, x.currency, x.invoiceId ?? `${x.date}|${x.title}`, x.expected, x.actual, x.amount].join("|");
    f.push(...mine.filter((x) => !stated.has(fact(x))));
    for (const x of mine) stated.add(fact(x));
  }
  f.push(...washCredits(state.invoices), ...unitScale(state.invoices), ...billingWindow(state.invoices));
  const hs: HoldStatus[] = holds.map((h) => holdStatus(h, state.invoices, today));
  for (const h of hs) f.push(...h.breaches);
  const seen = new Set<string>(), findings = f.filter((x) => !seen.has(x.id) && !!seen.add(x.id)).sort((a, b) => RANK[a.severity] - RANK[b.severity] || Number(b.amount) - Number(a.amount) || b.date.localeCompare(a.date));
  return { findings, holds: hs, snapshot: recoverySnapshot(state.recovery, hs) };
}
export * from "./common";
