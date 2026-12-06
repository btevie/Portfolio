"use client";
import { useAudited } from "@/lib/data/hooks";
import { isOpen } from "@/lib/data/selectors";
import { vendorMatrix } from "@/lib/quant/vendor-matrix";
import { useQuantMode, QuantToggle } from "./quant-panel";
import { Card } from "@/components/ui";
import { matrixTake } from "@/lib/quant/takeaways";
import { Take } from "./take";

export function VendorMatrixChart() {
  const on = useQuantMode();
  const { state, audits } = useAudited();
  const open = Object.fromEntries(Object.entries(audits).map(([id, a]) => [id, a.findings.filter((f) => isOpen(state, f, audits))]));
  const points = on ? vendorMatrix(state.invoices, open).filter((p) => p.volatility !== null && p.bills >= 3) : [];
  const maxY = Math.max(0.1, ...points.map((p) => p.volatility!));
  const x = (v: number) => 30 + v * 270, y = (v: number) => 170 - (v / maxY) * 160;
  return (
    <>
      <QuantToggle />
      {on && (
        <Card className="mb-4 p-4">
          <h2 className="text-sm font-semibold">Vendor risk matrix</h2>
          {points.length > 0 && <Take className="mt-1">{matrixTake(points)}</Take>}
          {points.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">Needs a vendor with at least 3 bills.</p> : (<>
            <svg viewBox="0 0 320 195" className="mt-2 h-auto w-full max-w-xl" role="img" aria-label="Share of bills with findings against price volatility">
              <rect x="30" y="10" width="270" height="160" fill="none" stroke="var(--border)" />
              <line x1="165" x2="165" y1="10" y2="170" stroke="var(--border)" strokeDasharray="3 3" /><line x1="30" x2="300" y1="90" y2="90" stroke="var(--border)" strokeDasharray="3 3" />
              {points.map((p, n) => <g key={`${p.vendorId}${p.currency}`}><circle cx={x(p.errorRate)} cy={y(p.volatility!)} r="7" fill="var(--chart-1)" fillOpacity="0.8" /><text x={x(p.errorRate)} y={y(p.volatility!) + 3} textAnchor="middle" fontSize="8" fill="var(--card)">{n + 1}</text></g>)}
              <text x="165" y="188" textAnchor="middle" fontSize="9" fill="var(--muted-foreground)">Bills with findings (0 to 100%)</text>
              <text transform="translate(12 90) rotate(-90)" textAnchor="middle" fontSize="9" fill="var(--muted-foreground)">Volatility (0 to {Math.round(maxY * 100)}%)</text>
            </svg>
            <ol className="mt-2 list-decimal pl-5 text-xs text-muted-foreground">{points.map((p) => <li key={`${p.vendorId}${p.currency}`}>{p.vendorName} ({p.currency}): {Math.round(p.errorRate * 100)}% flagged, {Math.round(p.volatility! * 100)}% volatility, {p.bills} bills</li>)}</ol>
          </>)}
        </Card>
      )}
    </>
  );
}
