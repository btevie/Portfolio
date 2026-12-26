import { auditAll, isOpen, today, type Audits } from "./data/selectors";
import { allCliffs, coverageMap, type Cliff, type CoverageRow } from "./coverage-map";
import { primarySignal, type PrimarySignal } from "./signal";
import type { AppState } from "./types";

/**
 * One pass over the state, shared by every screen. Ingested bills are audited once (rules, 3-way and payment-rail checks, and the
 * Level 1-3 statistics all run inside that single audit, which is cached by content). Everything else a screen shows (the one takeaway
 * per bill, the coverage map) is derived from that same result, lazily, and kept for as long as the state object is the same.
 */
export interface Analysis {
  audits: Audits;
  /** The takeaway for one bill; null when nothing is open on it. */
  signalFor: (invoiceId: string) => PrimarySignal | null;
  /** Billing cycles per vendor as of `asOf`. */
  coverage: (asOf?: string, months?: number) => CoverageRow[];
  /** Renewal, notice and promo dates coming up, soonest first. */
  cliffs: (asOf?: string) => Cliff[];
}

const memo = new WeakMap<AppState, Analysis>();

export function analyze(state: AppState): Analysis {
  const hit = memo.get(state);
  if (hit) return hit;
  let audited: Audits | null = null; // screens that only need coverage or dates never pay for the audit
  const audit = () => (audited ??= auditAll(state));
  const signals = new Map<string, PrimarySignal | null>();
  const maps = new Map<string, CoverageRow[]>();
  let cliffs: { asOf: string; list: Cliff[] } | null = null;
  const a: Analysis = {
    get audits() { return audit(); },
    signalFor(id) {
      if (signals.has(id)) return signals.get(id)!;
      const audits = audit(), inv = state.invoices.find((i) => i.id === id), own = audits[id];
      const sig = inv && own && !inv.isCredit ? primarySignal(inv, own.findings.filter((f) => isOpen(state, f, audits)), { contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), invoices: state.invoices }) : null;
      signals.set(id, sig);
      return sig;
    },
    coverage(asOf = today(), months = 12) {
      const k = `${asOf}|${months}`;
      let r = maps.get(k);
      if (!r) maps.set(k, (r = coverageMap(state, asOf, months)));
      return r;
    },
    cliffs(asOf = today()) {
      if (!cliffs || cliffs.asOf !== asOf) cliffs = { asOf, list: allCliffs(state, asOf) };
      return cliffs.list;
    },
  };
  memo.set(state, a);
  return a;
}
