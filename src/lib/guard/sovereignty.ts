import { D, Decimal, str2 } from "../audit/money";
import { caseFigures } from "../recovery";
import type { AppState } from "../types";
import { dealStatuses } from "./deals";

/**
 * "100% yours": what the person kept against what a negotiation app would have taken.
 * The 35%-60% range is the fee those apps typically charge on savings. It is an assumption, shown as one, and per currency (never summed across).
 */
export const BROKER_CUT = { low: "0.35", high: "0.60" } as const;

export interface KeptLine { label: string; amount: string; basis: string }
export interface Ledger {
  currency: string;
  kept: string;
  lines: KeptLine[];
  /** Fees a 35%-60% broker would have charged on `kept`. */
  feeLow: string;
  feeHigh: string;
  /** What the person would have left after the broker's cut, best and worst case. */
  leftHigh: string;
  leftLow: string;
}

/** Money that came back to the person, confirmed by them or by a bill: refunds and applied credit on cases, and deals that showed up on a bill. */
export function sovereigntyLedgers(state: Pick<AppState, "invoices" | "recovery" | "guard">, asOf: string): Ledger[] {
  const by = new Map<string, { cases: Decimal; deals: Decimal; nCases: number; nDeals: number }>();
  const slot = (c: string) => { const v = by.get(c) ?? { cases: D(0), deals: D(0), nCases: 0, nDeals: 0 }; by.set(c, v); return v; };
  for (const r of state.recovery) {
    if (r.source === "demo") continue;
    const f = caseFigures(r);
    if (f.resolved.gt(0)) { const v = slot(r.currency); v.cases = v.cases.plus(f.resolved); v.nCases++; }
  }
  for (const s of dealStatuses(state, asOf)) {
    let landed = D(s.landedTotal);
    // A credit that is already counted as a refund on a dispute with the same vendor is not counted twice.
    if (s.deal.kind === "credit" && state.recovery.some((r) => r.source !== "demo" && r.vendorId === s.deal.vendorId && r.currency === s.deal.currency && r.updatedAt >= s.deal.promisedOn && caseFigures(r).resolved.gte(landed))) landed = D(0);
    if (landed.gt(0)) { const v = slot(s.deal.currency); v.deals = v.deals.plus(landed); v.nDeals++; }
  }
  return [...by].map(([currency, v]) => {
    const kept = v.cases.plus(v.deals);
    const feeLow = kept.times(BROKER_CUT.low), feeHigh = kept.times(BROKER_CUT.high);
    const lines: KeptLine[] = [];
    if (v.nCases) lines.push({ label: "Refunds and credit from disputes", amount: str2(v.cases), basis: `${v.nCases} case${v.nCases === 1 ? "" : "s"}, as you recorded them` });
    if (v.nDeals) lines.push({ label: "Promised discounts that landed", amount: str2(v.deals), basis: `${v.nDeals} deal${v.nDeals === 1 ? "" : "s"}, matched to your bills to the cent` });
    return { currency, kept: str2(kept), lines, feeLow: str2(feeLow), feeHigh: str2(feeHigh), leftHigh: str2(kept.minus(feeLow)), leftLow: str2(kept.minus(feeHigh)) };
  }).filter((l) => D(l.kept).gt(0)).sort((a, b) => D(b.kept).comparedTo(D(a.kept)));
}

/** One file with everything kept in this browser, so leaving takes one click. */
export const WORKSPACE_KIND = "overbill-workspace";
export interface WorkspaceFile { kind: typeof WORKSPACE_KIND; version: 2; exportedAt: string; state: AppState; subscriptions: unknown; money?: unknown; leverage?: unknown }

export function workspaceFile(state: AppState, subscriptions: unknown, money?: unknown, leverage?: unknown, now = new Date()): string {
  // Keep the original three-argument `(state, subscriptions, date)` form readable for existing callers.
  if (money instanceof Date) { now = money; money = undefined; }
  const file: WorkspaceFile = { kind: WORKSPACE_KIND, version: 2, exportedAt: now.toISOString(), state, subscriptions, ...(money !== undefined ? { money } : {}), ...(leverage !== undefined ? { leverage } : {}) };
  return JSON.stringify(file, null, 2);
}

/** Splits a workspace file into the state JSON the normal restore reads and its local side stores. */
export function readWorkspace(raw: string): { state: string; subscriptions: unknown; money?: unknown; leverage?: unknown } | null {
  try {
    const x = JSON.parse(raw) as Record<string, unknown> | null;
    if (!x || x.kind !== WORKSPACE_KIND || (x.version !== 1 && x.version !== 2) || typeof x.state !== "object" || x.state === null) return null;
    return { state: JSON.stringify(x.state), subscriptions: x.subscriptions ?? null, ...(x.money !== undefined ? { money: x.money } : {}), ...(x.leverage !== undefined ? { leverage: x.leverage } : {}) };
  } catch { return null; }
}
