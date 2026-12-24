"use client";
import Link from "next/link";
import { useMemo } from "react";
import { BellRing, Gauge, Lightbulb, TrendingUp, Zap } from "lucide-react";
import { Button } from "@/components/ui";
import { actions } from "@/lib/data/store";
import { useAudited } from "@/lib/data/hooks";
import { isOpen, today } from "@/lib/data/selectors";
import { isSimulated } from "@/lib/evidence";
import { formatMoney } from "@/lib/audit/money";
import { personalPrecision, precisionTable } from "@/lib/quant/personal-precision";
import { readout } from "@/quant/level21/calibration";
import { rankByExpectedValue } from "@/lib/quant/ev-rank";
import { disputeStats } from "@/lib/dispute-analytics";
import { expectedBills, intervalWords } from "@/lib/expected-bills";
import { fmtDate } from "@/lib/format";
import type { AuditFinding, ExceptionRuleId } from "@/lib/types";
import { vendorHref } from "@/lib/private-ref";

/** Checks that can be switched off per vendor, so a repeat "this is fine" can become a standing rule. */
const REMEMBERABLE = new Set<string>(["price_history", "unexpected_fee"]);
const ASK_AFTER = 2;

/** After the person has called the same check fine twice for one vendor, offer to stop asking. One tap, undoable. */
export function RememberSuggestion({ finding, vendorId, vendorName }: { finding: AuditFinding; vendorId: string; vendorName: string }) {
  const { state, audits } = useAudited();
  const n = useMemo(() => {
    if (!REMEMBERABLE.has(finding.ruleId)) return 0;
    if (state.settings.exceptions.some((e) => e.vendorId === vendorId && e.ruleId === finding.ruleId)) return 0;
    const mine = new Set(state.invoices.filter((i) => i.vendorId === vendorId).map((i) => i.id));
    return Object.values(audits).filter((a) => mine.has(a.invoiceId)).flatMap((a) => a.findings)
      .filter((f) => f.ruleId === finding.ruleId && state.decisions[f.id] === "dismissed").length;
  }, [state, audits, finding.ruleId, vendorId]);
  if (n < ASK_AFTER) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-primary-soft/40 p-3 text-sm" data-testid="remember-suggestion">
      <Lightbulb className="size-4 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 basis-56">You have said this is fine {n} times for {vendorName}. Stop flagging it for them?</p>
      <Button size="sm" variant="primary" onClick={() => actions.addVendorException(vendorId, finding.ruleId as ExceptionRuleId, `Dismissed ${n} times`)}>Yes, stop flagging</Button>
    </div>
  );
}

/** What happened the last times the person disputed this kind of problem, from their own recorded cases. Quiet until there are two. */
export function OutcomeHint({ ruleId, currency }: { ruleId: string; currency: string }) {
  const { state } = useAudited();
  const t = disputeStats(state.recovery, today()).find((s) => s.currency === currency)?.byType.find((o) => o.key === ruleId);
  if (!t || t.cases < 2 || t.yield === null) return null;
  const pct = Math.round(t.yield * 100);
  return (
    <p className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="outcome-hint">
      <TrendingUp className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>Your past {t.label.toLowerCase()} disputes: {t.cases} cases, {pct}% of the money claimed came back.{pct < 25 ? " Worth gathering stronger proof first." : ""}</span>
    </p>
  );
}

/** A vendor that bills on a steady rhythm has gone quiet. Says so once, with a link, instead of leaving the person to notice. */
export function MissingBillNote() {
  const { state } = useAudited();
  const late = useMemo(() => expectedBills(state.invoices, today(), { skipVendorIds: new Set(state.vendors.filter((v) => v.monitoring?.enabled === false).map((v) => v.id)) }).filter((b) => b.state === "overdue"), [state]);
  const top = late[0];
  if (!top) return null;
  return (
    <p className="mx-auto flex w-fit max-w-full items-center gap-2 rounded-full bg-card/80 px-4 py-2 text-center text-xs text-muted-foreground" data-testid="missing-bill">
      <BellRing className="size-3.5 shrink-0 text-warn" aria-hidden />
      <span><Link href={vendorHref(top.vendorId)} className="font-medium text-foreground underline-offset-4 hover:underline">{top.vendorName}</Link> usually bills {intervalWords(top.intervalDays)}. The one due {fmtDate(top.expectedOn)} has not arrived{late.length > 1 ? `, and ${late.length - 1} more ${late.length === 2 ? "is" : "are"} late` : ""}.</span>
    </p>
  );
}

/** How likely this kind of finding is to be real: the backtest's rate, moved by what the person has decided before. Plain words, with the basis. */
export function LikelyReal({ finding }: { finding: AuditFinding }) {
  const { state, audits } = useAudited();
  const r = useMemo(() => personalPrecision(finding.ruleId, Object.values(audits).flatMap((a) => a.findings), state.decisions), [audits, state.decisions, finding.ruleId]);
  // No percentage without enough outcomes behind it: an unmeasured check would otherwise read as a coin toss.
  if (finding.informational || readout(r.p, r.n).state !== "OK") return null;
  const pct = Math.round(r.p * 100), lo = Math.round(r.lo * 100), hi = Math.round(r.hi * 100);
  return (
    <p className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="likely-real">
      <Gauge className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span><strong className="font-semibold text-foreground">About {pct}% likely to be a real error</strong> (somewhere between {lo}% and {hi}%). {r.decided ? `Based on tests plus your own ${r.decided} decision${r.decided === 1 ? "" : "s"} on this kind of finding.` : "Based on tests on generated bills. It adjusts as you decide on findings of this kind."}</span>
    </p>
  );
}

/** The few findings worth the next minutes, by expected money per minute of effort, with the person's own hit rates. One currency at a time. */
export function BestUseOfTime({ currency, limit = 3 }: { currency: string; limit?: number }) {
  const { state, audits } = useAudited();
  const top = useMemo(() => {
    const all = Object.values(audits).flatMap((a) => a.findings);
    const byInv = new Map(state.invoices.map((i) => [i.id, i]));
    const open = all.filter((f) => isOpen(state, f, audits) && byInv.get(f.invoiceId)?.currency === currency && !isSimulated(byInv.get(f.invoiceId)!));
    const byType = disputeStats(state.recovery.filter((r) => r.status === "recovered" || r.status === "dismissed"), today()).find((s) => s.currency === currency)?.byType ?? [];
    return rankByExpectedValue(open, undefined, undefined, precisionTable(all, state.decisions), { currency, own: (rule) => byType.find((o) => o.key === rule) })
      .filter((r) => Number(r.net) > 0).slice(0, limit).map((r) => ({ ...r, invoice: byInv.get(r.finding.invoiceId)!, shown: readout(r.precision, personalPrecision(r.finding.ruleId, all, state.decisions).n).state === "OK" }));
  }, [state, audits, currency, limit]);
  if (!top.length) return null;
  return (
    <section aria-label="Best use of your time" className="mb-4 rounded-2xl bg-primary-soft/40 p-4" data-testid="best-use">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Zap className="size-4 text-primary" aria-hidden />Best use of your next {top.reduce((n, r) => n + r.minutes, 0)} minutes</h2>
      <ol className="mt-2 divide-y divide-border/60 text-sm">
        {top.map((r) => (
          <li key={r.finding.id}>
            <Link href={`/invoices/${r.invoice.id}`} className="flex min-h-11 items-center gap-3 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{r.invoice.vendorName}: {r.finding.title}</span><span className="num block text-xs text-muted-foreground">{r.shown ? `${Math.round(r.precision * 100)}% likely real, ` : ""}about {r.minutes} min, due {fmtDate(r.invoice.dueDate)}</span></span>
              <span className="num shrink-0 font-semibold">{formatMoney(r.expected, currency as never)}</span>
            </Link>
          </li>
        ))}
      </ol>
      <p className="mt-1 text-xs text-muted-foreground">Ranked by expected recovery (amount × how often this check is right × how often vendors agree, using your own closed disputes once you have two) less your time at 20 an hour. Ones not worth that time are left out here. An estimate, not a promise.</p>
    </section>
  );
}
