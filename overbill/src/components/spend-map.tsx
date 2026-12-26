"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Button, Disclosure } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { downloadBlob } from "@/lib/download";
import { fmtDate } from "@/lib/format";
import { vendorHref } from "@/lib/private-ref";
import { byMonth, vendorMonthCsv, priceMoves, quarters, quartersCsv, spendCurrencies, spendMap, spendMapCsv, unmatchedCredits, type SpendBy, type SpendRow } from "@/lib/spend-map";

const PERIODS = [[3, "3 months"], [6, "6 months"], [12, "12 months"], [0, "All"]] as const;
const SHOWN = 6;
const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleString("en", { month: "short", year: "numeric", timeZone: "UTC" });

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)} className="min-h-9 cursor-pointer rounded-md px-2.5 text-xs ring-1 ring-line aria-pressed:bg-muted aria-pressed:font-semibold pointer-coarse:min-h-11">{text}</button>)}
    </div>
  );
}

export function SpendMapPanel() {
  const { state } = useAudited();
  const [months, setMonths] = useState<number>(6);
  const [by, setBy] = useState<SpendBy>("vendor");
  const [cur, setCur] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const day = today();
  const currencies = useMemo(() => spendCurrencies(state, day), [state, day]);
  const currency = [cur, state.settings.currency].find((c) => c && currencies.includes(c)) ?? currencies[0];
  const map = useMemo(() => (currency ? spendMap(state, currency, months, by, day) : null), [state, currency, months, by, day]);
  const moves = useMemo(() => (currency ? priceMoves(state, currency, day) : []), [state, currency, day]);
  const byQuarter = useMemo(() => (currency ? quarters(state, currency, day) : []), [state, currency, day]);
  const monthly = useMemo(() => (currency ? byMonth(state, currency, day) : []), [state, currency, day]);
  // A year-earlier column of nothing but dashes says nothing, so it appears once the history reaches back that far.
  const yearly = monthly.some((m) => m.lastYear !== null);
  const loose = useMemo(() => (currency ? unmatchedCredits(state, currency) : { count: 0, total: "0.00" }), [state, currency]);
  if (!map) return null;
  // Unit prices can carry more than two decimals (per kWh, per litre); those are shown in full.
  const price = (v: string) => (v.split(".")[1]?.length ?? 0) > 2 ? `${map.currency} ${v}` : formatMoney(v, map.currency);
  const money = (v: string, signed = false) => formatMoney(v, map.currency, { signed });
  const top = Math.max(...map.rows.map((r) => Number(r.total)), 1);
  const name = (r: SpendRow) => by === "vendor" ? <Link href={vendorHref(r.key)} className="font-medium hover:underline">{r.name}</Link> : <span className="font-medium">{r.name}</span>;

  return (
    <section aria-labelledby="spend-map-h" data-testid="spend-map" className="min-w-0 rounded-xl bg-card p-4 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="spend-map-h" className="text-base font-semibold">Where your money goes</h2>
        <div className="flex flex-wrap gap-3">
          {currencies.length > 1 && <Choice label="Currency" value={map.currency} options={currencies.map((c) => [c, c] as const)} onChange={setCur} />}
          <Choice label="Period" value={months} options={PERIODS} onChange={setMonths} />
          <Choice label="Group by" value={by} options={[["vendor", "Vendor"], ["category", "Category"]] as const} onChange={setBy} />
        </div>
      </div>

      <p className="num mt-3 font-heading text-2xl font-semibold">{money(map.total)}</p>
      <p className="num text-sm text-muted-foreground">
        {map.from === map.to ? monthName(map.to) : `${monthName(map.from)} to ${monthName(map.to)}`}{map.running && " (month still running)"} · {map.bills} bill{map.bills === 1 ? "" : "s"} · {money(map.monthlyAverage)} a month
      </p>
      {map.change !== null && <p className={`num text-sm ${Number(map.change) > 0 ? "text-warn" : ""}`}>{money(map.change, true)}{map.changePct !== null && ` (${map.changePct > 0 ? "+" : ""}${map.changePct.toFixed(0)}%)`} against the {months} months before</p>}

      <ul className="mt-3 space-y-2">
        {(all ? map.rows : map.rows.slice(0, SHOWN)).map((r) => (
          <li key={r.key}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{name(r)}</span>
              <span className="num shrink-0">{money(r.total)} <span className="text-muted-foreground">{Math.round(r.share * 100)}%</span></span>
            </div>
            <div aria-hidden className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-chart-1" style={{ width: `${Math.max(0, (Number(r.total) / top) * 100)}%` }} /></div>
          </li>
        ))}
      </ul>

      {map.movers.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-semibold">Biggest changes</h3>
          <ul className="mt-1 divide-y divide-line text-sm">{map.movers.map((r) => (
            <li key={r.key} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5">
              <span className="min-w-0">{name(r)}</span>
              <span className="num ml-auto"><span className="text-muted-foreground">{money(r.previous!)} → {money(r.total)}</span> <span className={Number(r.change) > 0 ? "font-semibold text-warn" : "font-semibold"}>{money(r.change!, true)}</span></span>
            </li>
          ))}</ul>
        </div>
      )}

      {map.why && Number(map.change) !== 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-semibold">Why it changed</h3>
          <dl className="num mt-1 divide-y divide-line text-sm">
            {([["New vendors", map.why.newVendors], ["No bill this time", map.why.goneVendors], ["More or fewer bills", map.why.billCount], ["Bigger or smaller bills", map.why.billSize]] as const).filter(([, v]) => Number(v) !== 0).map(([label, v]) => (
              <div key={label} className="flex justify-between gap-3 py-1.5"><dt>{label}</dt><dd className={Number(v) > 0 ? "text-warn" : ""}>{money(v, true)}</dd></div>
            ))}
          </dl>
        </div>
      )}

      {loose.count > 0 && <p className="num mt-3 text-xs text-muted-foreground">{loose.count} credit note{loose.count === 1 ? "" : "s"} ({money(loose.total)}) match no bill, so nothing here has them taken off.</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {map.rows.length > SHOWN && <Button size="sm" variant="secondary" onClick={() => setAll((v) => !v)} aria-expanded={all}>{all ? "Show fewer" : `Show all ${map.rows.length}`}</Button>}
        <Button size="sm" variant="secondary" onClick={() => downloadBlob(spendMapCsv(map, by), `overbill-spend-${map.from}-to-${map.to}.csv`, "text/csv")}>Download CSV</Button>
      </div>

      {moves.length > 0 && (
        <Disclosure className="mt-3 ring-1 ring-line" title="Unit price changes" subtitle={`${moves.length} line${moves.length === 1 ? "" : "s"} priced differently from the first bill`}>
          <ul className="divide-y divide-line text-sm">{moves.slice(0, 12).map((p) => (
            <li key={p.key} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
              <span className="min-w-0"><Link href={vendorHref(p.vendorId)} className="font-medium hover:underline">{p.vendorName}</Link> · {p.description}<span className="num block text-xs text-muted-foreground">{price(p.firstPrice)} ({fmtDate(p.firstDate)}) → {price(p.latestPrice)} ({fmtDate(p.latestDate)})</span></span>
              <span className={`num ml-auto text-right font-semibold ${p.changePct > 0 ? "text-warn" : ""}`}>{p.changePct > 0 ? "+" : ""}{p.changePct.toFixed(1)}%<span className="block text-xs font-normal text-muted-foreground">{money(p.onLatest, true)} on the latest bill</span></span>
            </li>
          ))}</ul>
          <p className="mt-2 text-xs text-muted-foreground">Lines are matched by their wording. A different plan or size under the same name looks like a price change.</p>
        </Disclosure>
      )}

      <Disclosure className="mt-3 ring-1 ring-line" title="By month" subtitle={yearly ? "Against the same month last year" : "Every month, gaps included"}>
        <div className="overflow-x-auto"><table className="num w-full text-sm">
          <caption className="sr-only">Spent per month in {map.currency}</caption>
          <thead><tr className="text-left text-xs text-muted-foreground"><th scope="col">Month</th><th scope="col" className="pl-3 text-right">Spent</th>{yearly && <><th scope="col" className="pl-3 text-right">A year before</th><th scope="col" className="pl-3 text-right">Change</th></>}</tr></thead>
          <tbody className="divide-y divide-line">{monthly.slice(0, 12).map((m) => <tr key={m.month}><th scope="row" className="py-1.5 text-left font-normal whitespace-nowrap">{monthName(m.month)}</th><td className="pl-3 text-right">{money(m.spent)}</td>{yearly && <><td className="pl-3 text-right text-muted-foreground">{m.lastYear === null ? "–" : money(m.lastYear)}</td><td className={`pl-3 text-right ${Number(m.change) > 0 ? "text-warn" : ""}`}>{m.change === null ? "–" : money(m.change, true)}</td></>}</tr>)}</tbody>
        </table></div>
        <Button size="sm" variant="secondary" className="mt-2" onClick={() => downloadBlob(vendorMonthCsv(state, map.currency, day), "overbill-vendor-by-month.csv", "text/csv")}>Download vendor by month</Button>
      </Disclosure>

      <Disclosure className="mt-3 ring-1 ring-line" title="By quarter" subtitle="Spent, tax and fees">
        <div className="overflow-x-auto"><table className="num w-full text-sm">
          <caption className="sr-only">Spent, tax and fees per quarter in {map.currency}</caption>
          <thead><tr className="text-left text-xs text-muted-foreground"><th scope="col">Quarter</th><th scope="col" className="pl-3 text-right">Spent</th><th scope="col" className="pl-3 text-right">Tax on bills</th><th scope="col" className="pl-3 text-right">Fees</th></tr></thead>
          <tbody className="divide-y divide-line">{byQuarter.slice(0, 8).map((q) => <tr key={q.quarter}><th scope="row" className="py-1.5 text-left font-normal">{q.quarter}</th><td className="pl-3 text-right">{money(q.spent)}</td><td className="pl-3 text-right">{money(q.tax)}</td><td className="pl-3 text-right">{money(q.fees)}</td></tr>)}</tbody>
        </table></div>
        <p className="mt-2 text-xs text-muted-foreground">Tax is what the bills print, not what you can reclaim. The download also lists credit notes and their tax.</p>
        <Button size="sm" variant="secondary" className="mt-2" onClick={() => downloadBlob(quartersCsv(byQuarter, map.currency), "overbill-quarters.csv", "text/csv")}>Download quarters</Button>
      </Disclosure>
    </section>
  );
}
