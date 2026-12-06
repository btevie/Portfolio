"use client";
import { useSyncExternalStore } from "react";
import { formatMoney } from "@/lib/audit/money";
import { compareLines } from "@/lib/audit/line-compare";
import { configFromSettings } from "@/lib/audit/engine";
import { isSimulated, uncertainFieldLabels } from "@/lib/evidence";
import { today } from "@/lib/data/selectors";
import { varianceBridge } from "@/lib/quant/bridge";
import { rankByRecovery } from "@/lib/quant/recovery-rank";
import { priceBand, robustBaseline } from "@/lib/quant/robust";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Card } from "@/components/ui";
import dynamic from "next/dynamic";
import { Fingerprint, MathTelemetry, OutlierTelemetry, RuleTelemetry } from "./telemetry";
import { bandTake, bridgeTake, priorityTake } from "@/lib/quant/takeaways";
import { Take } from "./take";

// The heavy analysis loads only when Forensic mode is on, so ordinary bill pages do not download it.
const loading = () => <p className="text-sm text-muted-foreground">Loading analysis…</p>;
const ForensicTelemetry = dynamic(() => import("./forensic-telemetry").then((m) => m.ForensicTelemetry), { loading });
const ExtraChecks = dynamic(() => import("./extra-checks").then((m) => m.ExtraChecks), { loading });
const FrontierPanel = dynamic(() => import("./frontier-panel").then((m) => m.FrontierPanel), { loading });
const Frontier2Panel = dynamic(() => import("./frontier2-panel").then((m) => m.Frontier2Panel), { loading });

const KEY = "overbill.quant-mode", EVENT = "overbill-quant";
const read = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
const subscribe = (cb: () => void) => { window.addEventListener(EVENT, cb); window.addEventListener("storage", cb); return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); }; };
export const useQuantMode = () => useSyncExternalStore(subscribe, read, () => false);

export function setQuantMode(on: boolean) { try { localStorage.setItem(KEY, on ? "1" : "0"); } catch {} window.dispatchEvent(new Event(EVENT)); }

export function QuantToggle() {
  const on = useQuantMode();
  return (
    <label className="mb-4 flex min-h-11 cursor-pointer items-center justify-end gap-2 text-sm font-medium">
      <input type="checkbox" checked={on} onChange={(e) => setQuantMode(e.target.checked)} />
      Forensic audit mode
    </label>
  );
}

export function QuantPanel({ inv, invoices, settings, open }: { inv: Invoice; invoices: Invoice[]; settings: Parameters<typeof configFromSettings>[0]; open: AuditFinding[] }) {
  const on = useQuantMode();
  if (isSimulated(inv)) return null;
  const real = invoices.filter((i) => !i.isCredit && !isSimulated(i));
  const prev = compareLines(inv, { today: today(), invoices: real, contractRates: [], config: configFromSettings(settings) })?.previous;
  const bridge = prev ? varianceBridge(prev, inv) : null;
  const history = real.filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId && i.currency === inv.currency && i.date < inv.date).map((i) => Number(i.total));
  const base = robustBaseline(history);
  const ranked = rankByRecovery(open);
  const m = (v: string | number) => formatMoney(typeof v === "number" ? v.toFixed(2) : v, inv.currency);
  const max = bridge ? Math.max(Number(bridge.from), Number(bridge.to), 0.01) : 1;
  const bar = (label: string, text: string, value: number) => (
    <li key={label} className="text-sm"><div className="flex justify-between gap-3"><span className="min-w-0 truncate">{label}</span><span className="num shrink-0 font-medium">{text}</span></div>
      <div aria-hidden className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (Math.abs(value) / max) * 100)}%` }} /></div></li>
  );
  return (
    <>
      <QuantToggle />
      {on && (
        <Card className="mb-4 space-y-5 p-4">
          <OutlierTelemetry inv={inv} />
          <MathTelemetry inv={inv} />
          <RuleTelemetry inv={inv} />
          {bridge && <section><h3 className="mb-2 text-sm font-semibold">Variance bridge vs previous bill</h3>
            <Take className="mb-2">{bridgeTake(Number(bridge.from), Number(bridge.to), bridge.steps.map((s) => ({ label: s.label, delta: Number(s.delta) })))}</Take>
            <ul className="space-y-2">{bar("Previous total", m(bridge.from), Number(bridge.from))}{bridge.steps.map((s) => bar(s.label, formatMoney(s.delta, inv.currency, { signed: true }), Number(s.delta)))}{bar("This total", m(bridge.to), Number(bridge.to))}</ul></section>}
          <section><h3 className="mb-1 text-sm font-semibold">Price band</h3>
            <Take>{bandTake(base ? priceBand(base) : null, Number(inv.total))}</Take>
            <p className="text-sm text-muted-foreground">{base ? `Normal range ${m(Math.max(0, priceBand(base)[0]))} to ${m(priceBand(base)[1])} (${history.length} earlier bills).` : "Needs at least 3 earlier bills from this vendor."}</p></section>
          {ranked.length > 0 && <section><h3 className="mb-1 text-sm font-semibold">Recovery priority</h3>
            <Take>{priorityTake(ranked[0].finding.title)}</Take>
            <p className="mb-2 text-xs text-muted-foreground">Rough estimates from fixed assumptions, not measured odds.</p>
            <ol className="list-decimal space-y-1 pl-5 text-sm">{ranked.map((r) => <li key={r.finding.id}>{r.finding.title}: about {m(r.expected)} for ~{r.minutes} min</li>)}</ol></section>}
          <ForensicTelemetry key={inv.id} inv={inv} open={open} />
          <ExtraChecks inv={inv} />
          <FrontierPanel inv={inv} open={open} />
          <Frontier2Panel inv={inv} />
          <Fingerprint inv={inv} />
          <section><h3 className="mb-1 text-sm font-semibold">Audit trace</h3>
            <p className="text-xs text-muted-foreground">Read from: {inv.extraction ?? "manual entry"}.{inv.uncertainFields?.length ? ` Uncertain fields: ${uncertainFieldLabels(inv).join(", ")}.` : ""}</p>
            <ul className="mt-2 space-y-2 text-xs">{open.map((f) => <li key={f.id}><span className="font-medium">{f.ruleId} · {f.confidence} confidence</span><ul className="list-disc pl-5 text-muted-foreground">{f.evidence.map((e, n) => <li key={n}>{e}</li>)}</ul></li>)}</ul></section>
        </Card>
      )}
    </>
  );
}
