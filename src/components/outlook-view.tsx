"use client";
import Link from "next/link";
import { useMemo } from "react";
import { TrendsPanel } from "@/components/analytics-panels";
import { CalendarClock } from "lucide-react";
import { Disclosure, EmptyState, LinkButton } from "@/components/ui";
import { isSimulated } from "@/lib/evidence";
import { BufferAndShock } from "@/components/buffer-and-shock";
import { RiseForecast } from "@/components/econ/rise-forecast";
import { DiscountWatch } from "@/components/ap/discount-watch";
import { D, formatMoney } from "@/lib/audit/money";
import { useVendorStats } from "@/lib/data/hooks";
import { actionQueue, dashboardMetrics, stakeByVendor } from "@/lib/data/selectors";
import { setSearch } from "@/lib/search-intent";
import { Gauge } from "@/components/home-board";
import { BillRiskPanel } from "@/components/odds/bill-risk-panel";
import { DeductiblePanel } from "@/components/odds/deductible-panel";
import { vendorHref } from "@/lib/private-ref";

/** Detail panels start closed, so the page opens on the forecast and the rest is one tap away. */
function Detail({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <Disclosure title={title} subtitle={subtitle}>{children}</Disclosure>;
}

/** Spending outlook, trends, vendor price changes and where money at stake sits. Moved here from the home screen so Home stays light. */
export function OutlookView() {
  const { state, audits, stats } = useVendorStats();
  const m = useMemo(() => dashboardMetrics(state, audits, 6), [state, audits]);
  const cur = m.currency;
  const queue = useMemo(() => actionQueue(state, audits), [state, audits]);
  const vendors = useMemo(() => stakeByVendor(queue, cur), [queue, cur]);
  const vendorTotal = vendors.reduce((a, v) => a.plus(v.amount), D(0));
  const limit = (s: (typeof stats)[number]) => (s.vendor.billing === "variable" ? 15 : 5);
  const moved = stats.filter((s) => s.changePct !== null && s.changePct >= 5 && s.vendor.monitoring.enabled).sort((a, b) => b.changePct! - a.changePct!);
  if (!state.invoices.some((i) => !i.isCredit)) return (
    <div className="grid min-w-0 gap-4"><EmptyState icon={CalendarClock} title="Nothing to forecast yet" action={<LinkButton href="/invoices/new" variant="primary">Check a bill</LinkButton>}>Add bills and your monthly spending and price changes show here.</EmptyState><DeductiblePanel /></div>
  );
  return (
    <div className="grid min-w-0 gap-4">
      <DiscountWatch invoices={state.invoices.filter((i) => !i.voided && !isSimulated(i))} withinDays={30} />
      <TrendsPanel part="panels" />
      <section aria-labelledby="outlook-h" className="min-w-0">
        <h2 id="outlook-h" className="mb-2 text-lg font-semibold">Spending outlook</h2>
        <TrendsPanel part="forecast" />
      </section>
      <Disclosure title="More forecasts" subtitle="Cash to keep ready, likely price rises, expensive months">
        <div className="grid min-w-0 gap-4 [&>figure]:p-0">
          <BufferAndShock invoices={state.invoices} currency={cur} />
          <RiseForecast />
          <BillRiskPanel invoices={state.invoices.filter((i) => !isSimulated(i))} vendors={state.vendors} currency={cur} />
        </div>
      </Disclosure>
      <DeductiblePanel />
        <Detail title="Vendor price changes" subtitle="Latest vs usual charge">
          {moved.length === 0 ? <p className="text-sm text-muted-foreground">No monitored vendor has moved beyond its normal range.</p> : (
            <>
              <div className="overflow-x-auto"><table className="num w-full text-sm">
                <caption className="sr-only">Latest and usual charge per vendor</caption>
                <thead><tr className="eyebrow text-left"><th scope="col" className="pb-1 font-semibold">Vendor</th><th scope="col" className="pb-1 pl-3 text-right font-semibold">Latest</th><th scope="col" className="pb-1 pl-3 text-right font-semibold">Usual</th><th scope="col" className="pb-1 pl-3 text-right font-semibold">Change</th><th scope="col" className="hidden pb-1 pl-3 text-right font-semibold sm:table-cell">Alert at</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {moved.map((s) => (
                    <tr key={s.vendor.id}>
                      <th scope="row" className="py-1.5 text-left font-medium"><Link href={vendorHref(s.vendor.id)} className="hover:underline">{s.vendor.name}</Link></th>
                      <td className="num py-1.5 pl-2 text-right">{formatMoney(s.latest!.total, s.latest!.currency)}</td>
                      <td className="num py-1.5 pl-2 text-right text-muted-foreground">{s.average ? formatMoney(s.average, s.latest!.currency) : "—"}</td>
                      <td className={`pl-3 py-1.5 text-right font-semibold ${s.changePct! >= limit(s) ? "text-warn" : "text-muted-foreground"}`}>+{s.changePct}%{s.changePct! >= limit(s) ? <span className="sr-only"> (over threshold)</span> : null}</td>
                      <td className="hidden pl-3 py-1.5 text-right text-muted-foreground sm:table-cell">{limit(s)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}
        </Detail>

        <Detail title="Where the money at stake sits" subtitle="Open findings by vendor">
          {vendors.length === 0 ? <p className="text-sm text-muted-foreground">No open problems.</p> : (
            <>
            <Gauge parts={[...vendors.slice(0, 3).map((v) => ({ name: v.vendorName, amount: v.amount })), ...(vendors.length > 3 ? [{ name: "Others", amount: vendors.slice(3).reduce((a, v) => a.plus(v.amount), D(0)) }] : [])]} total={formatMoney(vendorTotal, cur)} />
            <ol className="-mx-2 grid">
              {vendors.slice(0, 4).map((v, n) => {
                const pct = vendorTotal.gt(0) ? v.amount.div(vendorTotal).times(100).toNumber() : 0;
                return (
                  <li key={v.vendorId}>
                    <Link href="/invoices?status=attention" onClick={() => setSearch("invoices", v.vendorName)} className="grid grid-cols-[1.25rem_1fr] gap-x-3 rounded-md px-2 py-2 transition-colors duration-150 hover:bg-canvas">
                      <span className="num pt-0.5 text-sm font-semibold text-subtle">{n + 1}</span>
                      <span className="min-w-0">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 break-words text-sm font-medium">{v.vendorName}</span>
                          <span className="num flex shrink-0 items-baseline gap-2 text-sm font-semibold"><span>{formatMoney(v.amount, cur)}</span><span className="min-w-[3ch] text-right text-xs font-normal text-muted-foreground">{Math.round(pct)}%</span></span>
                        </span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{v.findings} open problem{v.findings === 1 ? "" : "s"}</span>
                        <span aria-hidden className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-bad/60" style={{ width: `${Math.max(2, Math.round(pct))}%` }} /></span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
            </>
          )}
        </Detail>
    </div>
  );
}
