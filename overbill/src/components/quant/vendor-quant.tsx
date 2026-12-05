"use client";
import { useState } from "react";
import { hygieneScore, whatIfSaving } from "@/lib/audit/quant/score";
import { median, sigmaBand } from "@/lib/audit/quant/stats";
import { formatMoney } from "@/lib/audit/money";
import { Card } from "@/components/ui";
import type { AuditFinding, Currency, Invoice } from "@/lib/types";

function BandLine({ values }: { values: number[] }) {
  const band = sigmaBand(values);
  if (!band) return <p className="text-xs text-muted-foreground">Needs 3 bills for a ±1.5σ band.</p>;
  const min = Math.min(...values, band[0]), span = Math.max(...values, band[1]) - min || 1;
  const y = (v: number) => 38 - ((v - min) / span) * 36;
  return (
    <svg viewBox="0 0 200 40" preserveAspectRatio="none" className="h-12 w-full" role="img" aria-label={`${values.length} bills with a plus or minus 1.5 sigma band`}>
      <rect x="0" width="200" y={y(band[1])} height={y(band[0]) - y(band[1])} className="fill-muted-foreground/15" />
      <polyline points={values.map((v, i) => `${(i / (values.length - 1)) * 200},${y(v)}`).join(" ")} fill="none" className="stroke-primary" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function VendorQuant({ invoices, findings, currency }: { invoices: Invoice[]; findings: Record<string, AuditFinding[]>; currency: Currency }) {
  const [cut, setCut] = useState(5);
  const own = invoices.filter((i) => i.currency === currency && !i.isCredit).sort((a, b) => a.date.localeCompare(b.date));
  const values = own.map((i) => Number(i.total));
  const score = hygieneScore(own, findings);
  if (score === null) return null;
  const spanDays = (Date.parse(own[own.length - 1].date) - Date.parse(own[0].date)) / 86_400_000;
  const perYear = spanDays >= 28 ? ((own.length - 1) / spanDays) * 365 : null;
  return (
    <Card className="mb-5 grid gap-4 p-4 sm:grid-cols-3">
      <div><p className="text-xs text-muted-foreground">Billing hygiene</p><p className="text-2xl font-semibold tabular-nums">{score}<span className="text-sm font-normal text-muted-foreground">/100</span></p></div>
      <div><p className="mb-1 text-xs text-muted-foreground">Totals, ±1.5σ</p><BandLine values={values} /></div>
      <div>
        <label htmlFor="whatif" className="text-xs text-muted-foreground">What if bills were <span className="tabular-nums">{cut}%</span> lower?</label>
        <input id="whatif" type="range" min={0} max={30} value={cut} onChange={(e) => setCut(Number(e.target.value))} className="min-h-9 w-full accent-primary" />
        <p className="text-sm font-semibold tabular-nums">{perYear === null ? "Needs bills 4+ weeks apart." : `${formatMoney(whatIfSaving(median(values), perYear, cut).toFixed(2), currency)} a year`}</p>
      </div>
    </Card>
  );
}
