"use client";
import { useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { eigenRisicoForYear } from "@/lib/eigen-risico";
import { simulateDeductible, SPREADS } from "@/lib/odds/deductible-sim";
import { Disclosure, fieldClass } from "@/components/ui";

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function DeductiblePanel() {
  const plan = useAppState().medicalPlan;
  const now = today(), thisYear = Number(now.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [visits, setVisits] = useState("4");
  const [cost, setCost] = useState("100");
  const [spread, setSpread] = useState<keyof typeof SPREADS>("medium");
  const [used, setUsed] = useState<string | null>(null);
  const er = eigenRisicoForYear(year);
  const saved = plan?.currency === "EUR" && plan.year === year ? plan.deductibleMet ?? "0" : "0";
  const num = (s: string) => Math.max(0, Number(s.replace(",", ".")) || 0);
  const r = simulateDeductible({ visitsPerYear: num(visits), typicalCost: num(cost), spread, deductible: Number(er.amount), used: num(used ?? saved), fromMonth: year === thisYear ? Number(now.slice(5, 7)) : 1 });
  const pct = (c: number) => (c > 0.99 ? "over 99%" : c < 0.01 ? "under 1%" : `${Math.round(c * 100)}%`);
  const field = (label: string, value: string, set: (v: string) => void) => <label className="min-w-0 text-xs text-muted-foreground">{label}<input inputMode="decimal" className={fieldClass} value={value} onChange={(e) => set(e.target.value)} /></label>;
  return (
    <Disclosure title="Eigen risico forecast" subtitle="Dutch health insurance: when your deductible is likely to be used up">
      <div className="space-y-3 px-5 py-4 text-sm">
        <div role="group" aria-label="Year" className="flex gap-1">{[thisYear, thisYear + 1].map((y) => <button key={y} type="button" aria-pressed={year === y} onClick={() => { setYear(y); setUsed(null); }} className={`min-h-11 cursor-pointer rounded-full px-4 font-semibold ring-1 ring-line ${year === y ? "bg-primary text-primary-foreground" : ""}`}>{y}</button>)}</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {field("Paid care visits a year", visits, setVisits)}
          {field("Typical cost of one (€)", cost, setCost)}
          <label className="min-w-0 text-xs text-muted-foreground">How much costs vary<select className={fieldClass} value={spread} onChange={(e) => setSpread(e.target.value as keyof typeof SPREADS)}><option value="low">A little</option><option value="medium">A fair amount</option><option value="high">A lot</option></select></label>
          {field("Already used (€)", used ?? saved, setUsed)}
        </div>
        <p role="status"><strong>{pct(r.byYearEnd)}</strong> chance of using all {formatMoney(er.amount, "EUR")} in {year}.{r.likelyMonth ? <> More likely than not by <strong>{MONTH[r.likelyMonth - 1]}</strong>.</> : " Not more likely than not in any month."} On average you pay about {formatMoney(r.expectedOwnCost.toFixed(0), "EUR")}{year === thisYear ? " more" : ""}.</p>
        <ul aria-label="Chance used up by month" className="flex items-end gap-1">{r.byMonth.map((b) => (
          <li key={b.month} className="min-w-0 flex-1 text-center" title={`By end of ${MONTH[b.month - 1]}: ${pct(b.chance)}`}>
            <span aria-hidden className="flex h-16 items-end"><span className="block w-full rounded-t bg-primary/70" style={{ height: `${Math.max(2, b.chance * 100)}%` }} /></span>
            <span className="text-xs text-muted-foreground">{MONTH[b.month - 1].slice(0, 1)}</span><span className="sr-only">{MONTH[b.month - 1]}: {pct(b.chance)}</span>
          </li>
        ))}</ul>
        <p className="text-xs text-muted-foreground">A simulation of your own guesses, not a prediction.{er.stale ? ` No confirmed amount for ${year} yet: this uses the latest known one.` : ""} Never delay care you need. GP visits do not count, adult dental care is mostly outside basic insurance, and a hospital treatment is often counted in the year it starts, so ask your insurer before planning around it.</p>
      </div>
    </Disclosure>
  );
}
