"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { compareLines } from "@/lib/audit/line-compare";
import { configFromSettings } from "@/lib/audit/engine";
import { holdOf, isVerified } from "@/lib/audit/verified";
import { normalizeQuant } from "@/lib/audit/quant-config";
import { isSimulated, uncertainFieldLabels } from "@/lib/evidence";
import { today } from "@/lib/data/selectors";
import { varianceBridge } from "@/lib/quant/bridge";
import { rankByExpectedValue } from "@/lib/quant/ev-rank";
import { describeEvidence } from "@/lib/quant/evidence";
import { priceBand, robustBaseline } from "@/lib/quant/robust";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Disclosure } from "@/components/ui";
import { AuditSummary } from "./audit-summary";
import { ExtraChecks } from "./extra-checks";
import { FrontierPanel } from "./frontier-panel";
import { Frontier2Panel } from "./frontier2-panel";
import { Frontier3Panel } from "./frontier3-panel";
import { Frontier4Panel } from "./frontier4-panel";
import { Levels16Panel } from "./levels16-panel";
import { Frontier5Panel } from "./frontier5-panel";
import { LevelsPanel } from "./levels-panel";
import { Levels58Panel } from "./levels58-panel";
import { Fingerprint, MathTelemetry, OutlierTelemetry, RuleTelemetry } from "./telemetry";
import { ForensicTelemetry } from "./forensic-telemetry";

import { auditProofAsked, OPEN_AUDIT_PROOF } from "./audit-proof-open";
import { setStatistics, useStatistics } from "@/lib/prefs";

export function QuantPanel({ inv, invoices, settings, open }: { inv: Invoice; invoices: Invoice[]; settings: Parameters<typeof configFromSettings>[0]; open: AuditFinding[] }) {
  const search = useSearchParams();
  const wantsProof = search.get("proof") === "1";
  const [proofOpen, setProofOpen] = useState(() => wantsProof || auditProofAsked());
  const [seenProof, setSeenProof] = useState(wantsProof); // a link to the proof from this same bill: adjusted while rendering, not in an effect
  if (wantsProof !== seenProof) { setSeenProof(wantsProof); if (wantsProof) setProofOpen(true); }
  useEffect(() => { const open = () => setProofOpen(true); window.addEventListener(OPEN_AUDIT_PROOF, open); return () => window.removeEventListener(OPEN_AUDIT_PROOF, open); }, []);
  const chosen = useStatistics();
  const stats = chosen || wantsProof; // asking for the proof by link or command is asking for the workings too
  if (isSimulated(inv)) return null;
  // Every check below reads the figures, so none of them runs on figures that are not verified yet.
  if (holdOf(inv)) return (
    <Disclosure title="Audit Proof & Technical Details" subtitle="Needs quick review: checks wait for verified figures" open={proofOpen} onOpenChange={setProofOpen} keepMounted className="mb-4 ring-1 ring-border">
      <p data-testid="quant-held" className="text-sm text-muted-foreground">Settle the fields listed under “Needs quick review” at the top of this bill, and these checks run again.</p>
    </Disclosure>
  );
  const panels = normalizeQuant(settings.quant).panels; // Level 1 to 8 panels the person chose to show (Settings > Checks)
  const real = invoices.filter((i) => !i.isCredit && !isSimulated(i) && isVerified(i));
  const cmp = compareLines(inv, { today: today(), invoices: real, contractRates: [], config: configFromSettings(settings) });
  const bridge = cmp && !cmp.skipped ? varianceBridge(cmp.previous, inv) : null;
  const history = real.filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId && i.currency === inv.currency && i.date < inv.date).map((i) => Number(i.total));
  const base = robustBaseline(history), ranked = rankByExpectedValue(open, describeEvidence(inv, { today: today(), invoices: real, contractRates: [], config: configFromSettings(settings) } as never, open), undefined, undefined, { currency: inv.currency });
  const money = (v: string | number) => formatMoney(typeof v === "number" ? v.toFixed(2) : v, inv.currency);
  const max = bridge ? Math.max(Number(bridge.from), Number(bridge.to), 0.01) : 1;
  const bar = (label: string, text: string, value: number) => (
    <li key={label} className="text-sm"><div className="flex justify-between gap-3"><span className="min-w-0 break-words">{label}</span><span className="num shrink-0 font-medium">{text}</span></div>
      <div aria-hidden className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (Math.abs(value) / max) * 100)}%` }} /></div></li>
  );
  return (
    <Disclosure title="Audit Proof & Technical Details" subtitle="Automatic arithmetic, history, integrity and advanced pattern checks" open={proofOpen} onOpenChange={setProofOpen} keepMounted className="mb-4 ring-1 ring-border">
      <div className="space-y-5">
        <p className="text-xs text-muted-foreground">These checks run automatically on this device. Statistical signals are prompts to review a bill, not proof of an error.</p>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={stats} disabled={wantsProof} onChange={(e) => setStatistics(e.target.checked)} />Show statistics</label>
        {stats && <><AuditSummary inv={inv} open={open} panels={panels} />
        <OutlierTelemetry inv={inv} /><MathTelemetry inv={inv} /><RuleTelemetry inv={inv} /></>}
        {bridge && <section><h3 className="mb-2 text-sm font-semibold">Change from the previous bill</h3><ul className="space-y-2">{bar("Previous total", money(bridge.from), Number(bridge.from))}{bridge.steps.map((s) => bar(s.label, formatMoney(s.delta, inv.currency, { signed: true }), Number(s.delta)))}{bar("This total", money(bridge.to), Number(bridge.to))}</ul></section>}
        <section><h3 className="mb-1 text-sm font-semibold">Usual bill range</h3><p className="text-sm text-muted-foreground">{base ? `Normal range ${money(Math.max(0, priceBand(base)[0]))} to ${money(priceBand(base)[1])}, based on ${history.length} earlier bills.` : "Needs at least 3 earlier bills from this vendor."}</p></section>
        {ranked.length > 0 && <section><h3 className="mb-1 text-sm font-semibold">Recovery priority estimate</h3><p className="mb-2 text-xs text-muted-foreground">Amount × how often this kind of finding has been right in the audit’s own backtest (lower end of its 95% interval) × how often vendors concede it × how well the evidence supports it. A guide to where to start, not a promise.</p><ol className="list-decimal space-y-1 pl-5 text-sm">{ranked.map((r) => <li key={r.finding.id}>{r.finding.title}: about {money(r.expected)} for ~{r.minutes} min</li>)}</ol></section>}
        <ExtraChecks inv={inv} />
        {stats && <><ForensicTelemetry key={inv.id} inv={inv} open={open} />
        {panels.l1 && <FrontierPanel inv={inv} open={open} />}{panels.l2 && <Frontier2Panel inv={inv} />}{panels.l3 && <Frontier3Panel inv={inv} open={open} />}{panels.l4 && <Frontier4Panel inv={inv} open={open} />}
        <Levels16Panel inv={inv} />
        <Levels58Panel inv={inv} open={open} panels={panels} />
        <LevelsPanel inv={inv} />
        <Frontier5Panel inv={inv} open={open} />
        <Fingerprint inv={inv} /></>}
        <section><h3 className="mb-1 text-sm font-semibold">Capture details</h3><p className="text-xs text-muted-foreground">Read from: {inv.extraction ?? "manual entry"}.{inv.uncertainFields?.length ? ` Uncertain fields: ${uncertainFieldLabels(inv).join(", ")}.` : ""}</p>
          <ul className="mt-2 space-y-2 text-xs">{open.map((f) => <li key={f.id}><span className="font-medium">{f.ruleId} · {f.confidence} confidence</span><ul className="list-disc pl-5 text-muted-foreground">{f.evidence.map((e, n) => <li key={n}>{e}</li>)}</ul></li>)}</ul></section>
      </div>
    </Disclosure>
  );
}
