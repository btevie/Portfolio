"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { D, formatMoney } from "@/lib/audit/money";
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
import { BasicChecks, Fingerprint, MathTelemetry, OutlierTelemetry, RuleTelemetry } from "./telemetry";
import { ForensicTelemetry } from "./forensic-telemetry";


export function QuantPanel({ inv, invoices, settings, open }: { inv: Invoice; invoices: Invoice[]; settings: Parameters<typeof configFromSettings>[0]; open: AuditFinding[] }) {
  const search = useSearchParams();
  const wantsProof = search.get("proof") === "1";
  const top = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState(false);
  const specialist = asked || wantsProof; // a link or command to the proof shows every tool
  const asking = search.toString(); // each ask carries its own address, so asking twice opens it twice
  useEffect(() => { if (wantsProof) top.current?.scrollIntoView({ block: "start" }); }, [wantsProof, asking]); // a link or command to the proof lands on it
  if (isSimulated(inv)) return null;
  // Every check below reads the figures, so none of them runs on figures that are not verified yet.
  if (holdOf(inv)) return (
    <div ref={top} className="scroll-mt-20">
      <p data-testid="quant-held" className="text-sm text-muted-foreground">Settle the fields listed under “Needs quick review” at the top of this bill, and these checks run again.</p>
    </div>
  );
  const panels = normalizeQuant(settings.quant).panels; // Level 1 to 8 panels the person chose to show (Settings > Checks)
  const real = invoices.filter((i) => !i.isCredit && !isSimulated(i) && isVerified(i));
  const cmp = compareLines(inv, { today: today(), invoices: real, contractRates: [], config: configFromSettings(settings) });
  const bridge = cmp && !cmp.skipped ? varianceBridge(cmp.previous, inv) : null;
  const earlier = real.filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId && i.currency === inv.currency && i.date < inv.date).sort((a, b) => a.date.localeCompare(b.date));
  const history = earlier.map((i) => Number(i.total));
  const base = robustBaseline(history), ranked = rankByExpectedValue(open, describeEvidence(inv, { today: today(), invoices: real, contractRates: [], config: configFromSettings(settings) } as never, open), undefined, undefined, { currency: inv.currency });
  const money = (v: string | number) => formatMoney(typeof v === "number" ? v.toFixed(2) : v, inv.currency);
  const last = earlier[earlier.length - 1]; // totals can be compared even when a bill has no item lines to set side by side
  const diff = bridge ? D(bridge.to).minus(D(bridge.from)) : last ? D(inv.total).minus(D(last.total)) : null;
  const verdict = !diff ? null : diff.isZero() ? "Same total as your last bill" : `${money(diff.abs().toFixed(2))} ${diff.gt(0) ? "more" : "less"} than your last bill`;
  return (
    <div ref={top} className="scroll-mt-20 space-y-4">
      <section>
        <h3 className="text-base font-semibold">{verdict ?? "Nothing to compare with yet"}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">{base ? `Usually ${money(Math.max(0, priceBand(base)[0]))} to ${money(priceBand(base)[1])}, from ${history.length} earlier bills.` : "A usual price range needs 3 earlier bills from this vendor."}</p>
      </section>
      {bridge && bridge.steps.length > 0 && <section>
        <h4 className="sr-only">What changed</h4>
        <ul className="divide-y divide-line text-sm">{bridge.steps.map((s) => <li key={s.label} className="flex justify-between gap-3 py-2"><span className="min-w-0 break-words">{s.label}</span><span className="num shrink-0 font-medium">{formatMoney(s.delta, inv.currency, { signed: true })}</span></li>)}</ul>
      </section>}
      <ExtraChecks inv={inv} show="warnings" />
      <Disclosure key={wantsProof ? asking : "closed"} title="Advanced analysis" defaultOpen={wantsProof} keepMounted lazy flat>
        <div className="space-y-3">
          <BasicChecks inv={inv} />
          <ExtraChecks inv={inv} show="tools" />
          <div>
            <AuditSummary inv={inv} open={open} panels={panels} />
            <Disclosure title="Proof and dispute planning" defaultOpen={wantsProof} keepMounted lazy flat>
              <div className="space-y-5">
              {ranked.length > 0 && <section><h3 className="mb-1 text-sm font-semibold">Where to start</h3><p className="mb-2 text-xs text-muted-foreground">A rough guide based on the amount, the evidence and how often such claims succeed. Not a promise.</p><ol className="list-decimal space-y-1 pl-5 text-sm">{ranked.map((r) => <li key={r.finding.id}>{r.finding.title}: about {money(r.expected)} for ~{r.minutes} min</li>)}</ol></section>}
        <section><h3 className="mb-1 text-sm font-semibold">How this bill was read</h3><p className="text-xs text-muted-foreground">Read from: {inv.extraction ?? "manual entry"}.{inv.uncertainFields?.length ? ` Uncertain fields: ${uncertainFieldLabels(inv).join(", ")}.` : ""}</p>
          <ul className="mt-2 space-y-2 text-xs">{open.map((f) => <li key={f.id}><span className="font-medium">{f.title} · {f.confidence} confidence</span><ul className="list-disc pl-5 text-muted-foreground">{f.evidence.map((e, n) => <li key={n}>{e}</li>)}</ul></li>)}</ul></section>
              <OutlierTelemetry inv={inv} /><MathTelemetry inv={inv} /><RuleTelemetry inv={inv} />
              <ForensicTelemetry key={inv.id} inv={inv} open={open} /><Fingerprint inv={inv} />
              </div>
            </Disclosure>
            {specialist ? <>
              {panels.l1 && <FrontierPanel inv={inv} open={open} />}{panels.l2 && <Frontier2Panel inv={inv} />}{panels.l3 && <Frontier3Panel inv={inv} open={open} />}{panels.l4 && <Frontier4Panel inv={inv} open={open} />}
              <Levels16Panel inv={inv} />
              <Levels58Panel inv={inv} open={open} panels={panels} />
              <LevelsPanel inv={inv} />
              <Frontier5Panel inv={inv} open={open} />
            </> : <button type="button" onClick={() => setAsked(true)} className="min-h-11 w-full cursor-pointer border-t border-line text-left text-sm font-medium text-primary">Show specialist tools</button>}
          </div>
        </div>
      </Disclosure>
    </div>
  );
}
