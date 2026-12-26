import { isOpen, type Audits } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { AppState, ISODate, WorkpaperKind } from "../types";
import { planTiming, type TimingOptions } from "./discount-timing";
import { remittanceScan } from "./remittance-alerts";
import { alreadyLogged, digestOf, type WorkpaperInput } from "./workpaper";

/**
 * The evaluations worth keeping on file for each bill in a period: what the audit rules concluded, and what the payee-drift and
 * payment-timing checks concluded. An evaluation is returned only when it differs from the last one logged for the same bill,
 * so pressing the button twice adds nothing.
 */
export function pendingEvaluations(state: AppState, audits: Audits, period: string | null, today: ISODate, opts: TimingOptions = {}): (WorkpaperInput & { kind: WorkpaperKind })[] {
  const log = state.ap?.workpaper ?? [];
  const live = state.invoices.filter((i) => !i.isCredit && !isSimulated(i) && !i.voided);
  const bills = live.filter((i) => !period || i.date.startsWith(period));
  const drift = remittanceScan(live, state.vendors, state.ap, (i) => !period || i.date.startsWith(period)); // bills outside the period still count as paid history
  const out: (WorkpaperInput & { kind: WorkpaperKind })[] = [];
  for (const inv of bills) {
    const ref = `inv:${inv.id}`, name = `${inv.vendorName} ${inv.number}`;
    const a = audits[inv.id];
    if (a) {
      const findings = a.findings.map((f) => ({ id: f.id, sev: f.severity, cls: f.classification, risk: f.amountAtRisk, open: isOpen(state, f, audits), decision: state.decisions[f.id] ?? "open" }));
      const digest = digestOf({ c: a.classification, rules: a.rulesRun, findings });
      if (!alreadyLogged(log, "rule_eval", ref, digest)) out.push({ kind: "rule_eval", ref, summary: `${name}: ${a.classification}, ${findings.filter((f) => f.open).length} open of ${findings.length} finding${findings.length === 1 ? "" : "s"}`, detail: { digest, classification: a.classification, rulesRun: a.rulesRun as string[], findings: findings.map((f) => `${f.id} [${f.sev}] ${f.decision}`) } });
    }
    const rr = drift[inv.id], d = rr ? { ...rr.drift, hold: rr.hold, cleared: rr.cleared } : undefined, p = planTiming(inv, today, opts);
    const extra = rr ? rr.alerts.filter((a) => !a.field || !rr.drift.diffs.some((x) => x.field === a.field)).map((a) => a.code) : [];
    if (d || p) {
      const digest = digestOf({ drift: d ? [d.status, d.hold, d.cleared, d.diffs.map((x) => x.field + x.actual), d.sig, ...(extra.length ? [extra] : [])] : null, plan: p ? [p.action, p.payOn, p.payAmount, p.savings, p.penaltyNow, p.disputed] : null });
      if (!alreadyLogged(log, "quant_eval", ref, digest)) out.push({ kind: "quant_eval", ref, summary: `${name}: ${p?.action ?? "no timing"}${d?.hold ? (d.cleared ? ", payment details checked" : ", payment details differ: on hold") : ""}`, detail: { digest, ...(p ? { action: p.action, payOn: p.payOn ?? "none", payAmount: p.payAmount, savings: p.savings, penaltyNow: p.penaltyNow, disputed: p.disputed } : {}), ...(d ? { payeeStatus: d.status, payeeHold: d.hold && !d.cleared } : {}) } });
    }
  }
  return out;
}
