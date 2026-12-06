import type { AppState } from "./types";
import { cleanLine, DEFAULT_WORKSPACE, type Workspace } from "./workspace";

/**
 * The Piggy Bank: a plain count of what a person has built up on this device. It only ever reads counts and the person's own
 * display choices. No amounts are summed here (money stays in exact cents elsewhere), and no vendor names, numbers or wording
 * are copied out, so nothing sensitive can leak through this summary. Sample (demo or simulated) bills never count.
 */
export interface PiggySavings {
  /** Own bills that were read and audited. */
  bills: number;
  /** Distinct merchants across those bills. */
  merchants: number;
  /** Individual charge lines tracked across those bills. */
  charges: number;
  /** Disputes the person opened (dismissed ones and samples excluded). */
  disputes: number;
  /** Earliest bill date as "YYYY-MM", or null. */
  since: string | null;
}

export interface PiggySetup {
  /** The owl has a name, a non-default mood or a non-default accent. */
  owl: boolean;
  /** How many of opener, closer and sign-off the person wrote (0 to 3). */
  wording: number;
  views: number;
  goals: number;
}

export interface PiggySummary { savings: PiggySavings; setup: PiggySetup; hasHistory: boolean; hasSetup: boolean; isEmpty: boolean }

const count = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])-\d{2}/;

export function summarisePiggy(state: AppState, ws: Workspace, extras: { views?: number; goals?: number } = {}): PiggySummary {
  const own = state.invoices.filter((i) => i.source === "upload" && !i.isCredit && i.extraction !== "mock");
  let since: string | null = null;
  for (const i of own) { const m = MONTH.exec(i.date); if (m) { const k = `${m[1]}-${m[2]}`; if (!since || k < since) since = k; } }
  const savings: PiggySavings = {
    bills: own.length,
    merchants: new Set(own.map((i) => i.vendorId)).size,
    charges: own.reduce((n, i) => n + i.lineItems.length, 0),
    disputes: state.recovery.filter((r) => r.source !== "demo" && r.status !== "dismissed").length,
    since,
  };
  const wording = (["opener", "closer", "signoff"] as const).filter((k) => cleanLine(ws[k], 200)).length;
  const setup: PiggySetup = {
    owl: !!ws.owlName || ws.mood !== DEFAULT_WORKSPACE.mood || ws.accent !== DEFAULT_WORKSPACE.accent,
    wording,
    views: count(extras.views),
    goals: count(extras.goals),
  };
  const hasHistory = savings.bills > 0 || savings.disputes > 0;
  const hasSetup = setup.owl || setup.wording > 0 || setup.views > 0 || setup.goals > 0;
  return { savings, setup, hasHistory, hasSetup, isEmpty: !hasHistory && !hasSetup };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function sinceLabel(since: string | null): string | null {
  const m = since ? /^(\d{4})-(\d{2})$/.exec(since) : null;
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The saved setup as short phrases, in a stable order. Never includes the wording itself. */
export function setupLines(s: PiggySetup, ws: Workspace): string[] {
  const out: string[] = [];
  if (s.owl) out.push(ws.owlName ? `${ws.owlName}, your ${ws.mood} owl` : `A ${ws.mood} owl`);
  if (s.wording > 0) out.push(`${s.wording} of 3 dispute phrases in your own words`);
  if (s.views > 0) out.push(`${plural(s.views, "saved view")}`);
  if (s.goals > 0) out.push(`${plural(s.goals, "savings jar")}`);
  return out;
}
