"use client";
import { useMemo } from "react";
import { useAudited } from "@/lib/data/hooks";
import { isOpen } from "@/lib/data/selectors";
import { vendorMatrix } from "@/lib/quant/vendor-matrix";
import { Disclosure } from "@/components/ui";

export function VendorMatrixChart() {
  const { state, audits } = useAudited();
  const open = useMemo(() => Object.fromEntries(Object.entries(audits).map(([id, a]) => [id, a.findings.filter((f) => isOpen(state, f, audits))])), [state, audits]);
  const points = useMemo(() => vendorMatrix(state.invoices, open).filter((p) => p.volatility !== null && p.bills >= 3), [state.invoices, open]);
  const maxY = Math.max(0.1, ...points.map((p) => p.volatility!));
  const x = (v: number) => 30 + v * 270, y = (v: number) => 170 - (v / maxY) * 160;
  return (
    <Disclosure title="Patterns across vendors" subtitle="Flags and bill variation across providers" keepMounted className="mb-4 ring-1 ring-border">
      {points.length === 0 ? <p className="text-sm text-muted-foreground">Needs a provider with at least 3 bills.</p> : <>
        <svg viewBox="0 0 320 195" className="h-auto w-full max-w-xl" role="img" aria-label="Share of bills with findings against price variation">
          <rect x="30" y="10" width="270" height="160" fill="none" stroke="var(--border)" />
          <line x1="165" x2="165" y1="10" y2="170" stroke="var(--border)" strokeDasharray="3 3" /><line x1="30" x2="300" y1="90" y2="90" stroke="var(--border)" strokeDasharray="3 3" />
          {points.map((p, n) => <g key={`${p.vendorId}${p.currency}`}><circle cx={x(p.errorRate)} cy={y(p.volatility!)} r="7" fill="var(--chart-1)" fillOpacity="0.8" /><text x={x(p.errorRate)} y={y(p.volatility!) + 3} textAnchor="middle" fontSize="8" fill="var(--card)">{n + 1}</text></g>)}
          <text x="165" y="188" textAnchor="middle" fontSize="9" fill="var(--muted-foreground)">Bills with flags (0 to 100%)</text>
          <text transform="translate(12 90) rotate(-90)" textAnchor="middle" fontSize="9" fill="var(--muted-foreground)">Bill variation</text>
        </svg>
        <ol className="mt-2 list-decimal pl-5 text-xs text-muted-foreground">{points.map((p) => <li key={`${p.vendorId}${p.currency}`}>{p.vendorName} ({p.currency}): {Math.round(p.errorRate * 100)}% flagged, {Math.round(p.volatility! * 100)}% variation, {p.bills} bills</li>)}</ol>
      </>}
    </Disclosure>
  );
}
