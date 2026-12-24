"use client";
import Link from "next/link";
import { formatMoney } from "@/lib/audit/money";
import { centsToString } from "@/lib/quant/extreme/core";
import { categoryShock } from "@/quant/levels";
import { Disclosure } from "@/components/ui";
import { today } from "@/lib/data/selectors";
import { billVaR, MIN_MONTHS, monthlyTotals, steadiness } from "@/lib/odds/bill-risk";
import { ChartCard } from "@/components/charts/kpi-charts";
import type { Currency, Invoice, Vendor } from "@/lib/types";
import { vendorHref } from "@/lib/private-ref";

export function BillRiskPanel({ invoices, vendors, currency: preferred }: { invoices: Invoice[]; vendors: Vendor[]; currency: Currency }) {
  // Fall back to the currency most bills are in when none are in the preferred one.
  const count = (c: Currency) => invoices.filter((i) => i.currency === c).length;
  const currency = count(preferred) ? preferred : [...new Set(invoices.map((i) => i.currency))].sort((a, b) => count(b) - count(a))[0] ?? preferred;
  const totals = monthlyTotals(invoices, currency, today());
  const v = billVaR(totals), rows = steadiness(invoices, currency).slice(0, 6);
  const m = (n: number) => formatMoney(n.toFixed(2), currency);
  const shock = categoryShock(invoices, vendors, currency, today()), c = (n: number) => formatMoney(centsToString(n), currency);
  return (
    <ChartCard title="Expensive months" subtitle="What your past months say about a bad one">
      {v ? (
        <>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            {[["Typical month", v.typical], ["19 in 20 stay under", v.var95], ["Worst months average", v.cvar95]].map(([k, n]) => <div key={k as string}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="num mt-0.5 text-lg font-semibold">{m(n as number)}</dd></div>)}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">From {v.months} finished months, by bill date (95% value at risk and expected shortfall).{v.thin ? " With under 20 months, the last two figures are simply your most expensive month." : ""} A month with bills you never added looks cheaper than it was.</p>
        </>
      ) : <p className="text-sm text-muted-foreground">Needs {MIN_MONTHS} finished months of {currency} bills. You have {totals.length}.</p>}
      {shock && (
        <>
          <p className="mt-3 text-sm">Allowing for categories that run high in the same months, plan for a bad month of about <strong className="num">{c(shock.adjustedCents)}</strong>.</p>
          <Disclosure title="Technical Proof / Quant Audit" subtitle="How categories move together" className="mt-2 ring-1 ring-border">
            <p className="num text-xs text-muted-foreground">ES = mean + √(eᵀRe), e = each category’s 95% shortfall above its mean, R = max(0, correlation, shared-spike share), over {shock.months} months. Mean {c(shock.meanCents)} · independent {c(shock.independentCents)} · adjusted {c(shock.adjustedCents)} · all at once {c(shock.comonotoneCents)}.</p>
            <ul className="num mt-2 space-y-0.5 text-xs text-muted-foreground">{shock.pairs.slice(0, 5).map((p) => <li key={`${p.a}|${p.b}`}>{p.a} and {p.b}: correlation {p.correlation.toFixed(2)}, spikes shared {(p.together * 100).toFixed(0)}%</li>)}</ul>
          </Disclosure>
        </>
      )}
      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto"><table className="num w-full text-sm">
          <caption className="sr-only">How predictable each vendor&rsquo;s bills are, least predictable first</caption>
          <thead><tr className="eyebrow text-left"><th scope="col" className="pb-1 font-semibold">Vendor</th><th scope="col" className="pb-1 pl-3 text-right font-semibold">Average ± swing</th><th scope="col" className="pb-1 pl-3 text-right font-semibold">Predictability</th></tr></thead>
          <tbody className="divide-y divide-line">{rows.map((s) => (
            <tr key={s.vendorId}>
              <th scope="row" className="py-1.5 text-left font-medium"><Link href={vendorHref(s.vendorId)} className="hover:underline">{s.vendorName}</Link></th>
              <td className="py-1.5 pl-3 text-right">{m(s.mean)}{s.ratio !== null && <span className="text-muted-foreground"> ± {m(s.spread)}</span>}</td>
              <td className="py-1.5 pl-3 text-right">{s.label}{s.ratio !== null && <span className="block text-xs text-muted-foreground">score {s.ratio.toFixed(1)}</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </ChartCard>
  );
}
