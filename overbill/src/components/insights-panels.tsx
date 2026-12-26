"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { disputeStats, type Outcome } from "@/lib/dispute-analytics";
import { chiSquareP, pText } from "@/lib/quant/stats-core";
import { BENFORD_MIN, CENTS_MIN, portfolio, type Benford } from "@/lib/portfolio";
import { Disclosure } from "@/components/ui";
import { cn } from "@/lib/cn";
import { vendorHref } from "@/lib/private-ref";

const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} className={cn("min-h-9 cursor-pointer rounded-full px-3 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11", o.value === value ? "bg-selected text-background" : "bg-muted")}>{o.label}</button>)}
    </div>
  );
}

/** One series (what the bills show) with a tick where Benford's law expects it; the table below carries the same numbers. */
function DigitChart({ b }: { b: Benford }) {
  const max = Math.max(...b.rows.flatMap((r) => [r.observed, r.expected]), 0.01);
  const ordinal = b.position === 1 ? "First" : "Second";
  if (b.verdict === "too_few") return <p className="text-sm text-muted-foreground">{ordinal}-digit check needs {BENFORD_MIN} line amounts of 10 or more; there are {b.n}.</p>;
  return (
    <figure className="m-0">
      <p className="text-sm">{b.verdict === "consistent" ? "Close to the expected pattern." : "Differs from the expected pattern more than chance usually would. Fixed prices and small samples often explain this; it is a reason to look, not a finding."} <span className="num text-xs text-muted-foreground">χ² {b.chiSquare}, {pText(chiSquareP(b.chiSquare!, b.position === 1 ? 8 : 9))}, {b.n} amounts</span></p>
      <div aria-hidden className="mt-3 flex h-28 items-end gap-0.5 border-b border-border">
        {b.rows.map((r) => (
          <div key={r.digit} title={`Digit ${r.digit}: ${pct(r.observed)}, expected ${pct(r.expected)}`} className="relative flex h-full flex-1 items-end justify-center">
            <span className="w-full max-w-6 rounded-t bg-primary" style={{ height: `${(r.observed / max) * 100}%` }} />
            <span className="absolute inset-x-0 h-0.5 bg-foreground" style={{ bottom: `${(r.expected / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div aria-hidden className="flex gap-0.5">{b.rows.map((r) => <span key={r.digit} className="num flex-1 text-center text-xs text-muted-foreground">{r.digit}</span>)}</div>
      <p aria-hidden className="mt-1 flex gap-4 text-xs text-muted-foreground"><span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-primary" />Your bills</span><span className="flex items-center gap-1.5"><span className="h-0.5 w-3 bg-foreground" />Expected</span></p>
      <table className="sr-only"><caption>{ordinal} digit of line amounts</caption><thead><tr><th scope="col">Digit</th><th scope="col">Your bills</th><th scope="col">Expected</th></tr></thead><tbody>{b.rows.map((r) => <tr key={r.digit}><th scope="row">{r.digit}</th><td>{pct(r.observed)}</td><td>{pct(r.expected)}</td></tr>)}</tbody></table>
    </figure>
  );
}

type Tab = "mix" | "spread" | "cents" | "digits";

/** Invoices screen: nothing with no bills, one next step with a single bill, breakdowns once there is something to compare. */
export function BillPatterns() {
  const state = useAppState();
  const all = useMemo(() => portfolio(state), [state]);
  const [cur, setCur] = useState("");
  const [tab, setTab] = useState<Tab>("mix");
  const [digit, setDigit] = useState<"1" | "2">("1");
  const p = all.find((x) => x.currency === cur) ?? all[0];
  if (!p) return null;
  if (all.every((x) => x.bills < 2)) return <p className="mt-4 hidden text-sm text-muted-foreground sm:block">Add a second bill to compare prices and spot patterns. <Link href="/invoices/new" className="font-semibold text-primary underline">Add a bill</Link></p>;
  const money = (v: string) => formatMoney(v, p.currency);
  const share = Number(p.mix.total) > 0 ? Number(p.mix.recurring) / Number(p.mix.total) : 0;
  return (
    <Disclosure className="mt-4" title="Patterns across your bills" subtitle={`${p.bills} bill${p.bills === 1 ? "" : "s"} in ${p.currency}, ${pct(share)} of spend recurring`}>
      <div className="space-y-4" data-testid="bill-patterns">
        {all.length > 1 && <Choice label="Currency" value={p.currency} options={all.map((x) => ({ value: x.currency, label: x.currency }))} onChange={setCur} />}
        <Choice<Tab> label="Breakdown" value={tab} onChange={setTab} options={[{ value: "mix", label: "Recurring vs one-off" }, { value: "spread", label: "Price spread" }, { value: "cents", label: "Cent endings" }, { value: "digits", label: "Digit check" }]} />
        {tab === "mix" && <>
          <dl className="grid grid-cols-2 gap-3"><div><dt className="text-xs text-muted-foreground">Recurring ({p.mix.recurringBills} bills)</dt><dd className="num text-lg font-semibold">{money(p.mix.recurring)}</dd></div><div><dt className="text-xs text-muted-foreground">One-off or irregular ({p.mix.oneOffBills})</dt><dd className="num text-lg font-semibold">{money(p.mix.oneOff)}</dd></div></dl>
          <p className="text-xs text-muted-foreground">Recurring means a vendor’s bills arrive at a steady monthly, quarterly or yearly gap. Re-sent copies count once and confirmed credits are taken off.</p>
          <ul className="divide-y divide-border text-sm">{p.mix.series.map((s) => <li key={s.vendorId} className="flex justify-between gap-3 py-2"><Link href={vendorHref(s.vendorId)} className="min-w-0 truncate hover:underline">{s.vendorName} <span className="text-xs text-muted-foreground">{s.cadence}, {s.bills} bills</span></Link><span className="num font-medium">{money(s.total)}</span></li>)}</ul>
        </>}
        {tab === "spread" && (p.dispersion.length === 0 ? <p className="text-sm text-muted-foreground">Needs 3 bills from one vendor.</p> : (
          <table className="num w-full text-sm"><caption className="mb-2 text-left text-xs text-muted-foreground">How far a vendor’s bills sit from their middle bill, on average. Usage-based bills vary naturally.</caption>
            <thead><tr className="text-left text-xs text-muted-foreground"><th scope="col">Vendor</th><th scope="col" className="text-right">Middle</th><th scope="col" className="hidden text-right sm:table-cell">Lowest to highest</th><th scope="col" className="text-right">Spread</th></tr></thead>
            <tbody className="divide-y divide-border">{p.dispersion.map((d) => <tr key={d.vendorId}><th scope="row" className="py-2 text-left font-medium"><Link href={vendorHref(d.vendorId)} className="hover:underline">{d.vendorName}</Link></th><td className="text-right">{money(d.median)}</td><td className="hidden text-right text-muted-foreground sm:table-cell">{money(d.min)} to {money(d.max)}</td><td className="text-right font-semibold">±{d.spreadPct}%</td></tr>)}</tbody>
          </table>
        ))}
        {tab === "cents" && (p.cents.n < CENTS_MIN ? <p className="text-sm text-muted-foreground">Needs {CENTS_MIN} line amounts; there are {p.cents.n}.</p> : <>
          <ul className="space-y-2 text-sm">{p.cents.groups.map((g) => <li key={g.label}><div className="flex justify-between gap-3"><span>{g.label}</span><span className="num">{g.count} · {pct(g.share)}</span></div><div aria-hidden className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${g.share * 100}%` }} /></div></li>)}</ul>
          <p className="text-xs text-muted-foreground">Most common: {p.cents.top.map((t) => `${t.label} (${t.count})`).join(", ")}. Many whole amounts can mean estimates or flat fees.</p>
        </>)}
        {tab === "digits" && <>
          <Choice label="Digit" value={digit} onChange={setDigit} options={[{ value: "1", label: "First digit" }, { value: "2", label: "Second digit" }]} />
          <DigitChart b={digit === "1" ? p.first : p.second} />
        </>}
      </div>
    </Disclosure>
  );
}

function Rows({ rows, money }: { rows: Outcome[]; money: (v: string) => string }) {
  return (
    <div className="overflow-x-auto"><table className="num w-full text-sm">
      <thead><tr className="text-left text-xs text-muted-foreground"><th scope="col">Group</th><th scope="col" className="text-right">Claimed</th><th scope="col" className="pl-3 text-right">Back</th><th scope="col" className="pl-3 text-right">Yield</th><th scope="col" className="hidden pl-3 text-right sm:table-cell">Promises kept</th></tr></thead>
      <tbody className="divide-y divide-border">{rows.map((o) => <tr key={o.key}><th scope="row" className="py-2 pr-2 text-left font-medium">{o.label} <span className="block text-xs font-normal text-muted-foreground">{o.paidCases}/{o.cases} paid{o.realization !== null && <span className="sm:hidden">, {pct(o.realization)} of promises kept</span>}</span></th><td className="text-right">{money(o.claimed)}</td><td className="pl-3 text-right">{money((Number(o.credited) + Number(o.refunded)).toFixed(2))}</td><td className="pl-3 text-right font-semibold">{pct(o.yield)}</td><td className="hidden pl-3 text-right sm:table-cell">{pct(o.realization)}</td></tr>)}</tbody>
    </table></div>
  );
}

/** Disputes screen: shown once there are two cases, since one case is already fully described by its own timeline. */
export function DisputeOutcomes() {
  const state = useAppState();
  const all = useMemo(() => disputeStats(state.recovery, today(), state.settings.currency), [state.recovery, state.settings.currency]);
  const [cur, setCur] = useState("");
  const [by, setBy] = useState<"vendor" | "type">("vendor");
  const s = all.find((x) => x.currency === cur) ?? all[0];
  if (!s || state.recovery.length < 2) return null;
  const money = (v: string) => formatMoney(v, s.currency);
  const t = s.total;
  return (
    <Disclosure title="How disputes turn out" subtitle={`${t.cases} case${t.cases === 1 ? "" : "s"} in ${s.currency}, ${pct(t.yield)} of claims back`}>
      <div className="space-y-4" data-testid="dispute-outcomes">
        {all.length > 1 && <Choice label="Currency" value={s.currency} options={all.map((x) => ({ value: x.currency, label: x.currency }))} onChange={setCur} />}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([["Promised", money(t.promised), t.realization === null ? "No promises recorded" : `${pct(t.realization)} of it has arrived`], ["Refunded / credited", `${money(t.refunded)} / ${money(t.credited)}`, "As you recorded"], ["First answer", s.responseDays === null ? "—" : `${s.responseDays} days`, `Middle of ${s.responses}; ${s.awaiting} awaiting`], ["Time to money", s.cycleDays === null ? "—" : `${s.cycleDays} days`, "Middle of paid cases"]] as const).map(([k, v, h]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="num text-base font-semibold">{v}</dd><dd className="text-xs text-muted-foreground">{h}</dd></div>)}
        </dl>
        <Choice label="Group outcomes by" value={by} onChange={setBy} options={[{ value: "vendor", label: "By vendor" }, { value: "type", label: "By finding type" }]} />
        <Rows rows={by === "vendor" ? s.byVendor : s.byType} money={money} />
      </div>
    </Disclosure>
  );
}
