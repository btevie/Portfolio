"use client";
import { useEffect, useMemo, useState } from "react";
import { auditAll, auditAllFast, auditFast, peekAudit, primeAudit, vendorStats, type Audits } from "./selectors";
import { auditStateOffThread } from "../audit/audit-offthread";
import { useAppState } from "./store";
import { analyze } from "../pipeline";
import type { AppState } from "../types";

/** Below this many bills a whole audit is a few milliseconds, so it simply runs in place. Above it, the quant stage moves to a worker. */
export const TWO_STAGE_FROM = 150;

// Many mounted views ask for the same state's audits at once: share the instant verdicts and the one in-flight worker job per state.
const fastCache = new WeakMap<object, Audits>(), inflight = new WeakMap<object, Promise<Audits>>();
const fastFor = (state: AppState) => { let a = fastCache.get(state); if (!a) fastCache.set(state, (a = auditAllFast(state))); return a; };
// The newest full result. While a new one is being worked out, bills that have not changed keep their full findings, so totals do not dip and bounce back.
let last: { invoices: Map<string, object>; audits: Audits; settings: object; vendors: object; rates: object; medical: object | undefined } | null = null;
function whilePending(state: AppState): Audits {
  // The findings depend on settings, vendors, rates and medical bills too: a change to any of them makes the old per-bill findings stale.
  if (!last || last.settings !== state.settings || last.vendors !== state.vendors || last.rates !== state.contractRates || last.medical !== state.medicalBills) return fastFor(state);
  const changed = state.invoices.filter((i) => last!.invoices.get(i.id) !== i || !last!.audits[i.id]);
  // After a small edit only the edited bills are checked again; re-checking hundreds of untouched ones would stall the page.
  const out: Audits = changed.length > 5 ? { ...fastFor(state) } : auditFast(state, changed.map((i) => i.id));
  for (const i of state.invoices) if (last.invoices.get(i.id) === i && last.audits[i.id]) out[i.id] = last.audits[i.id];
  return out;
}
function deepFor(state: AppState): Promise<Audits> {
  let p = inflight.get(state);
  if (!p) inflight.set(state, (p = auditStateOffThread(state).then((audits) => { primeAudit(state, audits); last = { invoices: new Map(state.invoices.map((i) => [i.id, i])), audits, settings: state.settings, vendors: state.vendors, rates: state.contractRates, medical: state.medicalBills }; return audits; })));
  return p;
}

/**
 * Two-stage audits. A small book, or one whose full audit is already known, gets the full result straight away. A large new
 * state gets the instant exact-cent verdicts first (a subset of the final findings), then the full result from a Web Worker
 * once the Level 1-3 detectors finish. `provisional` is true until then.
 */
export function useAudited() {
  const state = useAppState();
  const big = state.invoices.length > TWO_STAGE_FROM;
  const [deep, setDeep] = useState<{ state: typeof state; audits: Audits } | null>(null);
  const known = useMemo(() => peekAudit(state), [state, deep]); // eslint-disable-line react-hooks/exhaustive-deps -- `deep` arriving primes the shared audit
  const settled = !big || known !== null || deep?.state === state;
  useEffect(() => {
    if (settled) return;
    let live = true;
    deepFor(state).then((audits) => { if (live) setDeep({ state, audits }); }).catch(() => { if (live) setDeep({ state, audits: auditAll(state) }); });
    return () => { live = false; };
  }, [state, settled]);
  const audits = useMemo(() => (!big || known ? auditAll(state) : deep?.state === state ? deep.audits : whilePending(state)), [state, big, known, deep]);
  return { state, audits, provisional: !settled };
}

export function useVendorStats() {
  const { state, audits } = useAudited();
  const stats = useMemo(() => vendorStats(state, audits), [state, audits]);
  return { state, audits, stats };
}

/** Audits plus the shared per-bill takeaway and coverage map, all from one pass over the state. */
export function useAnalysis() {
  const state = useAppState();
  const analysis = useMemo(() => analyze(state), [state]);
  return { state, analysis };
}
