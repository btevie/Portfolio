"use client";
import { Pill } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { reviewCase } from "@/lib/parity/case-clock";
import type { RecoveryRecord } from "@/lib/types";

export function CaseClockPanel({ r }: { r: RecoveryRecord }) {
  const { state, audits } = useAudited();
  const invoice = state.invoices.find((i) => i.id === r.invoiceId);
  const finding = invoice ? audits[invoice.id]?.findings.find((f) => f.id === r.findingId) : undefined;
  const v = reviewCase(r, today(), invoice, finding, state.recovery);
  return (
    <section aria-label="Clocks, holds and evidence" className="space-y-2 rounded-xl border border-line bg-card p-3 text-sm">
      <h3 className="font-semibold">Clocks, hold and evidence</h3>
      {v.clocks.length > 0 && <ul className="space-y-1">{v.clocks.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-2"><span>{c.label}: <span className="num">{fmtDate(c.date)}</span> <span className="text-xs text-muted-foreground">({c.source === "suggested" ? "suggested, not a legal deadline" : "entered by you"})</span></span>
          <Pill tone={c.daysLeft < 0 ? "bad" : c.daysLeft <= 3 ? "warn" : "info"}>{c.daysLeft < 0 ? `${-c.daysLeft} days over` : c.daysLeft === 0 ? "Today" : `${c.daysLeft} days`}</Pill></li>
      ))}</ul>}
      {v.hold && <p className="num">Disputed amount to hold: <strong>{formatMoney(v.hold.disputed, r.currency)}</strong>. Left after all open cases: <strong>{formatMoney(v.hold.payNow, r.currency)}</strong>. <span className="text-xs text-muted-foreground">Check your terms before withholding.</span></p>}
      <details>
        <summary className="min-h-11 cursor-pointer py-2 font-medium">Evidence {v.completeness}% complete{v.contradictions.length ? `, ${v.contradictions.length} to resolve` : ""}</summary>
        <ul className="space-y-1">{v.evidence.map((e) => <li key={e.label}><Pill tone={e.ok ? "ok" : "neutral"}>{e.ok ? "Have" : "Missing"}</Pill> {e.label}</li>)}</ul>
      </details>
      {v.contradictions.length > 0 && <ul role="alert" className="list-disc space-y-1 pl-5 text-warn">{v.contradictions.map((c) => <li key={c}>{c}</li>)}</ul>}
    </section>
  );
}
