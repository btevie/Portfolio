"use client";
import { monthlySpend } from "@/lib/analytics";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { formatMoney, isValidDecimal } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { headlineState, today } from "@/lib/data/selectors";
import { actions } from "@/lib/data/store";
import { fmtDate } from "@/lib/format";
import { annualLeakage } from "@/lib/insights/leakage";
import type { Forecast } from "@/lib/insights/montecarlo";
import { trackCap } from "@/lib/insights/out-of-pocket";
import { vendorCategory } from "@/lib/vendor-category";
import { renewalRadar } from "@/lib/insights/radar";
import { Button, Disclosure, Field, fieldClass } from "@/components/ui";
import { vendorHref } from "@/lib/private-ref";

const WARN_DAYS = 60;

export function RadarBanner() {
  const { state } = useAudited();
  const radar = useMemo(() => renewalRadar(state, today()), [state]);
  const soon = radar.filter((r) => r.daysLeft !== null && r.daysLeft >= 0 && r.daysLeft <= WARN_DAYS);
  return (
    <>
      {soon.map((r) => <p key={r.vendorId} role="status" className="rounded-xl border-l-4 border-l-warn bg-card px-4 py-3 text-sm ring-1 ring-line">
        <Link href={vendorHref(r.vendorId)} className="font-semibold hover:underline">{r.vendorName}</Link>: <span className="num">{r.daysLeft}</span> days {r.deadline ? `left to cancel or renegotiate (by ${fmtDate(r.deadline)})` : `until renewal on ${fmtDate(r.renewalDate!)}. Add the notice period to get your deadline`}.</p>)}
    </>
  );
}

export function DashboardInsights() {
  const { state } = useAudited();
  const radar = useMemo(() => renewalRadar(state, today()), [state]);
  return (
    <>
      <Disclosure title="Renewal radar">
        {radar.length === 0 ? <p className="text-sm text-muted-foreground">Needs three regularly spaced bills, or a renewal date on a vendor.</p> : <ul className="divide-y text-sm">{radar.map((r) => (
          <li key={r.vendorId} className="flex flex-wrap justify-between gap-2 py-2"><Link href={vendorHref(r.vendorId)} className="font-medium hover:underline">{r.vendorName}</Link>
            <span className="num text-muted-foreground">{r.cadence ?? "no clear rhythm"}{r.nextBill && ` · next bill about ${fmtDate(r.nextBill)}`}{r.deadline ? ` · decide by ${fmtDate(r.deadline)}` : r.renewalDate ? ` · renews ${fmtDate(r.renewalDate)}` : ""}</span></li>))}</ul>}
      </Disclosure>
      <Disclosure title="Spend forecast"><ForecastPanel /></Disclosure>
      <Disclosure title="Out-of-pocket cap"><CapPanel /></Disclosure>
    </>
  );
}

function ForecastPanel() {
  const { state, audits } = useAudited();
  const currency = state.settings.currency;
  // The same monthly totals as the spend chart (copies once, credits taken off, voided left out), finished months only.
  const bills = useMemo(() => (monthlySpend(headlineState(state).invoices, {}, {}, state.credits).find((s) => s.currency === currency)?.months ?? [])
    .filter((m) => m.month < today().slice(0, 7)).map((m) => ({ date: `${m.month}-01`, total: m.total })), [state, currency]);
  const [result, setResult] = useState<Forecast | null | undefined>(undefined);
  useEffect(() => {
    const worker = new Worker(new URL("../../lib/insights/forecast.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<Forecast | null>) => setResult(e.data);
    worker.onerror = () => setResult(null);
    worker.postMessage(bills);
    return () => worker.terminate();
  }, [bills]);
  const m = (v: number | string) => formatMoney(v, currency);
  if (result === undefined) return <p role="status" className="text-sm">Calculating…</p>;
  if (!result) return <p className="text-sm text-muted-foreground">Needs bills in at least three different months ({currency}).</p>;
  return (
    <div className="text-sm">
      <dl className="num grid grid-cols-3 gap-3">{([["Low", result.p5], ["Middle", result.p50], ["High", result.p95]] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k} month</dt><dd className="text-lg font-semibold">{m(v)}</dd></div>)}</dl>
      <p className="num mt-3">Open anomalies, if left and repeating: up to <strong className="text-warn">{m(annualLeakage(state, audits, currency).toFixed(2))}</strong> a year.</p>
      <p className="mt-1 text-xs text-muted-foreground">9 months in 10 should fall between low and high. Resampled from {result.months} months of your own bills. A rough range, especially with little history.</p>
    </div>
  );
}

function CapPanel() {
  const { state } = useAudited();
  const plan = state.plan;
  const [cap, setCap] = useState(plan?.cap ?? "");
  const [start, setStart] = useState(plan?.yearStart ?? `${today().slice(0, 4)}-01-01`);
  const [ids, setIds] = useState<string[]>(plan?.vendorIds ?? []);
  const view = plan ? trackCap(state.invoices, plan) : null;
  const [all, setAll] = useState(false);
  // Medical providers first: a coffee shop or an energy supplier rarely counts towards a health cap. Anything already ticked stays visible.
  const providers = state.vendors.filter((v) => all || ids.includes(v.id) || vendorCategory(v, state.invoices) === "Medical");
  const m = (v: string) => formatMoney(v, plan?.currency ?? state.settings.currency);
  const valid = isValidDecimal(cap) && Number(cap) > 0 && !!start && ids.length > 0;
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Annual out-of-pocket cap (${state.settings.currency})`} htmlFor="cap"><input id="cap" inputMode="decimal" className={fieldClass} value={cap} onChange={(e) => setCap(e.target.value.replace(",", "."))} /></Field>
        <Field label="Plan year starts" htmlFor="cap-start"><input id="cap-start" type="date" className={fieldClass} value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      </div>
      <fieldset><legend className="mb-1 font-medium">Providers that count</legend><div className="flex flex-wrap gap-x-4">{providers.map((v) => <label key={v.id} className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 shrink-0 accent-[var(--primary)]" checked={ids.includes(v.id)} onChange={(e) => setIds((x) => (e.target.checked ? [...x, v.id] : x.filter((i) => i !== v.id)))} />{v.name}</label>)}</div>{providers.length === 0 && <p className="text-muted-foreground">No medical providers yet.</p>}<label className="flex min-h-11 items-center gap-2 text-muted-foreground"><input type="checkbox" className="size-5 shrink-0 accent-[var(--primary)]" checked={all} onChange={(e) => setAll(e.target.checked)} />Show all providers</label></fieldset>
      <div className="flex gap-2"><Button variant="primary" disabled={!valid} onClick={() => actions.setPlan({ currency: state.settings.currency, cap, yearStart: start, vendorIds: ids })}>Save</Button>{plan && <Button onClick={() => actions.setPlan(undefined)}>Remove</Button>}</div>
      {view && <>
        <p className="num">Billed to you: {m(view.spent)} · remaining before cap: {m(view.remaining)}</p>
        <ul className="divide-y">{view.rows.filter((r) => Number(r.overCap) > 0).map((r) => <li key={r.invoice.id} className="py-2"><Link href={`/invoices/${r.invoice.id}`} className="font-medium text-warn hover:underline">{r.invoice.vendorName} {r.invoice.number}: {m(r.overCap)} billed after the cap</Link></li>)}</ul>
        <p className="text-xs text-muted-foreground">Assumes each bill total counts toward the cap. Check your policy before disputing.</p>
      </>}
    </div>
  );
}
