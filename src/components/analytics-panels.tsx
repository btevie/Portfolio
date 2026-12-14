"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { annualizedCreep, billBridge, fillMonths, forecastWithBands, monthlySpend, overlappingCoverage, recoveryFunnel, vendorReliability } from "@/lib/analytics";
import { formatMoney } from "@/lib/audit/money";
import { Disclosure } from "@/components/ui";
import { ChartLegend, useHidden } from "@/components/chart-legend";
import { useAudited } from "@/lib/data/hooks";
import { isOpen } from "@/lib/data/selectors";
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

function Panel({ fold, title, subtitle, label, testId, children }: { fold: boolean; title: string; subtitle: string; label: string; testId: string; children: React.ReactNode }) {
  if (fold) return <div data-testid={testId}><Disclosure title={title} subtitle={subtitle}>{children}</Disclosure></div>;
  return (
    <section aria-label={label} className="rounded-xl bg-card p-4 ring-1 ring-line" data-testid={testId}>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const MONTHS = 12;
const BAR = 44;
/** The hover highlight hugs the bar. By default it fills the month's whole slot, which with one month is the entire chart. */
function BarCursor({ x = 0, y = 0, width = 0, height = 0 }: { x?: number; y?: number; width?: number; height?: number }) {
  const w = Math.min(width, BAR + 16);
  return <rect x={x + (width - w) / 2} y={y} width={w} height={height} rx={8} fill="var(--muted)" />;
}
const monthName = (key: string, plus = 0, style: "short" | "long" = "short") => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + plus, 1)).toLocaleString("en", { month: style, ...(style === "long" || plus ? { year: "numeric" } : {}), timeZone: "UTC" });
};

/** Spending outlook: spend timeline with flagged months, 6-month forecast with bands, recovery funnel, overlapping cover. One currency at a time. */
export function TrendsPanel({ part }: { /** Laptop only: place the forecast and the panels separately. The panels become dropdowns, laid out by the parent. */ part?: "forecast" | "panels" }) {
  const fold = part === "panels";
  const { state, audits } = useAudited();
  const router = useRouter();
  // Only findings still open count, the same rule as the Home chart and the invoice list.
  const byInv = useMemo(() => Object.fromEntries(Object.entries(audits).map(([id, a]) => [id, a.findings.filter((f) => isOpen(state, f, audits))])), [state, audits]);
  const series = useMemo(() => monthlySpend(state.invoices, byInv, state.decisions, state.credits), [state.invoices, byInv, state.decisions, state.credits]);
  const funnel = useMemo(() => recoveryFunnel(state.recovery, state.invoices), [state.recovery, state.invoices]);
  const overlaps = useMemo(() => overlappingCoverage(state.invoices), [state.invoices]);
  const [cur, setCur] = useState<string | null>(null);
  const { hidden, toggle } = useHidden();
  const active = series.find((s) => s.currency === cur) ?? series.find((s) => s.currency === state.settings.currency) ?? series[0];
  const fc = useMemo(() => (active ? forecastWithBands(active.months.map((m) => m.total)) : null), [active]);
  const data = fillMonths(active?.months ?? []).slice(-MONTHS); // a month with no bill is shown as empty, not skipped
  const f = funnel.find((x) => x.currency === active?.currency);
  return (
    <div className={part === "panels" ? "contents" : part === "forecast" ? "flex flex-1 flex-col" : "mb-3 grid grid-cols-1 gap-3"} data-testid={part === "panels" ? undefined : "trends-panel"}>
      {part !== "panels" && active && (
        <figure className="m-0 flex flex-col rounded-xl bg-card p-4 max-lg:ring-1 max-lg:ring-line lg:flex-1">
          <figcaption className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold">Monthly spend and flagged months ({active.currency})</span>
            {series.length > 1 && <span className="flex gap-1">{series.map((s) => <button key={s.currency} type="button" aria-pressed={s.currency === active.currency} onClick={() => setCur(s.currency)} className="min-h-8 rounded-md px-2 text-xs ring-1 ring-line aria-pressed:bg-muted">{s.currency}</button>)}</span>}
          </figcaption>
          <div className="relative mt-2 h-48 lg:h-auto lg:min-h-48 lg:flex-1" aria-hidden>
            <div className="absolute inset-0"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.map((m) => ({ ...m, shown: hidden.has(m.flagged ? "flagged" : "other") ? 0 : m.total }))}>
                <CartesianGrid vertical={false} stroke="var(--color-border, #8884)" strokeOpacity={0.5} strokeDasharray="1 4" />
                <XAxis dataKey="month" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} tickFormatter={(k: string) => monthName(k)} /><YAxis domain={[0, Math.max(1, ...data.map((m) => m.total))]} niceTicks="snap125" width={52} tickFormatter={(v: number) => Math.round(v).toLocaleString("en")} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <RTooltip cursor={<BarCursor />} separator=": " formatter={(v) => [formatMoney(String(v), active.currency), "Spent"]} labelFormatter={(l) => monthName(String(l), 0, "long")}
                  contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 12, padding: "6px 10px", fontSize: 12, lineHeight: 1.35 }} itemStyle={{ color: "var(--popover-foreground)", padding: 0 }} labelStyle={{ color: "var(--muted-foreground)" }} />
                <Bar dataKey="shown" isAnimationActive={false} maxBarSize={BAR} radius={[6, 6, 0, 0]} onClick={(p: { payload?: { flaggedIds?: string[]; invoiceIds?: string[] } }) => { const id = p.payload?.flaggedIds?.[0] ?? p.payload?.invoiceIds?.[0]; if (id) router.push(`/invoices/${id}`); }} cursor="pointer">
                  {data.map((m) => <Cell key={m.month} fill={m.flagged ? "var(--color-warn, #d97706)" : "var(--chart-1, #4f46e5)"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer></div>
          </div>
          <table className="sr-only"><caption>Monthly spend in {active.currency}</caption><tbody>{data.map((m) => <tr key={m.month}><th scope="row">{monthName(m.month, 0, "long")}</th><td>{formatMoney(m.total.toFixed(2), active.currency)}</td><td>{m.flagged ? "has a flagged bill" : ""}</td></tr>)}</tbody></table>
          <ChartLegend items={[{ key: "other", label: "Months with nothing flagged", swatch: "bg-chart-1" }, { key: "flagged", label: "Flagged months", swatch: "bg-warn" }]} hidden={hidden} onToggle={toggle} />
          <p className="mt-1 text-xs text-muted-foreground">Amber months have a bill with a finding still open. Select a bar to open a bill.</p>
          {fc && (
            <table className="num mt-3 w-full text-xs"><caption className="mb-1 text-left text-sm font-semibold">Next 6 months (estimate)</caption>
              <thead><tr className="text-left text-muted-foreground"><th scope="col">Month</th><th scope="col" className="text-right">Expected</th><th scope="col" className="text-right">Likely range</th><th scope="col" className="text-right max-sm:hidden">Wider range</th></tr></thead>
              <tbody className="divide-y divide-line">{fc.map((p) => <tr key={p.step}><th scope="row" className="py-1.5 text-left font-normal">{monthName(active.months[active.months.length - 1].month, p.step)}</th><td className="text-right">{formatMoney(p.mean.toFixed(2), active.currency)}</td><td className="text-right text-muted-foreground">{Math.round(p.lo80).toLocaleString("en")}–{Math.round(p.hi80).toLocaleString("en")}</td><td className="text-right text-muted-foreground max-sm:hidden">{Math.round(p.lo95).toLocaleString("en")}–{Math.round(p.hi95).toLocaleString("en")}</td></tr>)}</tbody>
            </table>
          )}
          {!fc && <p className="mt-2 text-xs text-muted-foreground">No forecast yet: it needs 6 months with bills in {active.currency}, and you have {active.months.length}.</p>}
        </figure>
      )}
      {part !== "forecast" && f && (
        <Panel fold={fold} subtitle="Found, disputed, got back" title={`Money back so far (${f.currency})`} label="Recovery funnel" testId="funnel">
          <p className="num text-sm">Flagged {f.flagged} → Disputed {f.disputed} → Recovered {f.recovered}, win rate {Math.round(f.winRate * 100)}%</p>
          <p className="num text-xs text-muted-foreground">Back {formatMoney(f.recoveredAmount, f.currency)} of {formatMoney(f.claimed, f.currency)} claimed{f.roi !== null ? `, ${(f.roi * 100).toFixed(1)}% of ${formatMoney(f.spendAudited, f.currency)} audited` : ""}</p>
          {f.daysToRefund.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Days to refund: {f.daysToRefund.map((d) => `${d.vendor} ${d.days}`).join(", ")}</p>}
        </Panel>
      )}
      {part !== "forecast" && overlaps.length > 0 && (
        <Panel fold={fold} subtitle="Policies that may overlap" title="Possible double cover" label="Overlapping cover" testId="overlaps">
          <ul className="space-y-1 text-sm">{overlaps.map((o) => <li key={o.group}>{o.sentence} {o.lines.slice(0, 1).map((l) => <Link key={l.invoiceId} href={`/invoices/${l.invoiceId}`} className="underline">See bill</Link>)}</li>)}</ul>
        </Panel>
      )}
    </div>
  );
}
