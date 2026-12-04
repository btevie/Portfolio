"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { annualizedCreep, billBridge, forecastWithBands, monthlySpend, overlappingCoverage, recoveryFunnel, vendorReliability } from "@/lib/analytics";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import type { Invoice, Vendor } from "@/lib/types";

const live = (i: Invoice) => !i.isCredit && i.extraction !== "mock";

/** Vendor page: reliability badge, "why did my bill change?" bridge, and the yearly cost of any creep. */
export function VendorInsights({ vendor }: { vendor: Vendor }) {
  const { state, audits } = useAudited();
  const byInv = useMemo(() => Object.fromEntries(Object.entries(audits).map(([id, a]) => [id, a.findings])), [audits]);
  const mine = useMemo(() => state.invoices.filter((i) => i.vendorId === vendor.id && live(i)).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt), [state.invoices, vendor.id]);
  const rel = useMemo(() => vendorReliability(vendor, state, byInv), [vendor, state, byInv]);
  const bridge = useMemo(() => {
    const cur = mine[mine.length - 1], prev = [...mine].reverse().find((i, k) => k > 0 && i.currency === cur?.currency);
    return cur && prev ? billBridge(prev, cur) : null;
  }, [mine]);
  const creep = useMemo(() => annualizedCreep(mine), [mine]);
  if (mine.length === 0 || (!rel.enough && !bridge && !creep)) return null;
  const tone = rel.score >= 75 ? "text-ok" : rel.score >= 60 ? "text-warn" : "text-bad";
  const wf = bridge ? [["Usage", bridge.usage], ["Unit rate", bridge.rate], ["Fees, tax", bridge.fees]] as const : null;
  return (
    <section aria-label="Vendor insights" className="mb-5 space-y-3 rounded-xl bg-card px-4 py-3 ring-1 ring-line">
      {rel.enough && <p className={`text-sm font-semibold ${tone}`} data-testid="reliability">{rel.badge}</p>}
      {bridge && wf && (
        <div data-testid="bridge">
          <p className="text-sm">{bridge.sentence}</p>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
            {wf.map(([k, v]) => <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className={`num text-base font-semibold ${Number(v) > 0 ? "text-warn" : ""}`}>{formatMoney(v, bridge.currency, { signed: true })}</dd></div>)}
          </dl>
        </div>
      )}
      {creep && <p role="status" className="text-sm font-semibold text-warn" data-testid="creep">{creep.sentence}</p>}
    </section>
  );
}

const MONTHS = 12;

/** Charts & trends: spend timeline with flagged months, 6-month forecast with bands, recovery funnel, overlapping cover. One currency at a time. */
export function TrendsPanel() {
  const { state, audits } = useAudited();
  const router = useRouter();
  const byInv = useMemo(() => Object.fromEntries(Object.entries(audits).map(([id, a]) => [id, a.findings])), [audits]);
  const series = useMemo(() => monthlySpend(state.invoices, byInv, state.decisions, state.credits), [state.invoices, byInv, state.decisions, state.credits]);
  const funnel = useMemo(() => recoveryFunnel(state.recovery, state.invoices), [state.recovery, state.invoices]);
  const overlaps = useMemo(() => overlappingCoverage(state.invoices), [state.invoices]);
  const [cur, setCur] = useState<string | null>(null);
  const active = series.find((s) => s.currency === cur) ?? series[0];
  const fc = useMemo(() => (active ? forecastWithBands(active.months.map((m) => m.total)) : null), [active]);
  const data = active?.months.slice(-MONTHS) ?? [];
  const f = funnel.find((x) => x.currency === active?.currency);
  return (
    <div className="mb-4 space-y-4" data-testid="trends-panel">
      {active && (
        <figure className="m-0 rounded-xl bg-card p-4 ring-1 ring-line">
          <figcaption className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold">Spend and anomalies ({active.currency})</span>
            {series.length > 1 && <span className="flex gap-1">{series.map((s) => <button key={s.currency} type="button" aria-pressed={s.currency === active.currency} onClick={() => setCur(s.currency)} className="min-h-8 rounded-md px-2 text-xs ring-1 ring-line aria-pressed:bg-muted">{s.currency}</button>)}</span>}
          </figcaption>
          <div className="mt-2 h-48" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data}>
                <CartesianGrid vertical={false} stroke="var(--color-border, #8884)" strokeOpacity={0.5} strokeDasharray="1 4" />
                <XAxis dataKey="month" tick={{ fontSize: 12 }} /><YAxis width={48} tick={{ fontSize: 12 }} />
                <RTooltip formatter={(v) => formatMoney(String(v), active.currency)} labelFormatter={(l) => `${l}: click to open a flagged bill`} />
                <Bar dataKey="total" onClick={(p: { payload?: { flaggedIds?: string[]; invoiceIds?: string[] } }) => { const id = p.payload?.flaggedIds?.[0] ?? p.payload?.invoiceIds?.[0]; if (id) router.push(`/invoices/${id}`); }} cursor="pointer">
                  {data.map((m) => <Cell key={m.month} fill={m.flagged ? "var(--color-warn, #d97706)" : "var(--chart-1, #4f46e5)"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <table className="sr-only"><caption>Monthly spend in {active.currency}</caption><tbody>{data.map((m) => <tr key={m.month}><th scope="row">{m.month}</th><td>{formatMoney(m.total.toFixed(2), active.currency)}</td><td>{m.flagged ? "has a flagged bill" : ""}</td></tr>)}</tbody></table>
          <p className="mt-1 text-xs text-muted-foreground">Amber months have a bill with an open or confirmed finding. Tap a bar to open it.</p>
          {fc && (
            <table className="num mt-3 w-full text-xs"><caption className="mb-1 text-left text-sm font-semibold">Next 6 months (estimate)</caption>
              <thead><tr className="text-left text-muted-foreground"><th scope="col">Month</th><th scope="col" className="text-right">Expected</th><th scope="col" className="text-right">80% range</th><th scope="col" className="text-right">95% range</th></tr></thead>
              <tbody>{fc.map((p) => <tr key={p.step}><th scope="row" className="text-left font-normal">+{p.step}</th><td className="text-right">{formatMoney(p.mean.toFixed(2), active.currency)}</td><td className="text-right">{Math.round(p.lo80)}–{Math.round(p.hi80)}</td><td className="text-right">{Math.round(p.lo95)}–{Math.round(p.hi95)}</td></tr>)}</tbody>
            </table>
          )}
          {!fc && <p className="mt-2 text-xs text-muted-foreground">No forecast yet: it needs 6 months with bills in {active.currency}, and you have {active.months.length}.</p>}
        </figure>
      )}
      {f && (
        <section aria-label="Recovery funnel" className="rounded-xl bg-card p-4 ring-1 ring-line" data-testid="funnel">
          <h3 className="text-sm font-semibold">Recovery funnel ({f.currency})</h3>
          <p className="num mt-1 text-sm">Flagged {f.flagged} → Disputed {f.disputed} → Recovered {f.recovered}, win rate {Math.round(f.winRate * 100)}%</p>
          <p className="num text-xs text-muted-foreground">Back {formatMoney(f.recoveredAmount, f.currency)} of {formatMoney(f.claimed, f.currency)} claimed{f.roi !== null ? `, ${(f.roi * 100).toFixed(1)}% of ${formatMoney(f.spendAudited, f.currency)} audited` : ""}</p>
          {f.daysToRefund.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Days to refund: {f.daysToRefund.map((d) => `${d.vendor} ${d.days}`).join(", ")}</p>}
        </section>
      )}
      {overlaps.length > 0 && (
        <section aria-label="Overlapping cover" className="rounded-xl bg-card p-4 ring-1 ring-line" data-testid="overlaps">
          <h3 className="text-sm font-semibold">Possible double cover</h3>
          <ul className="mt-1 space-y-1 text-sm">{overlaps.map((o) => <li key={o.group}>{o.sentence} {o.lines.slice(0, 1).map((l) => <Link key={l.invoiceId} href={`/invoices/${l.invoiceId}`} className="underline">See bill</Link>)}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
