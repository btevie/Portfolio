"use client";
import { useEffect, useId, useRef, useState } from "react";
import { LineChart as LineChartIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { ChartLegend, useHidden, type LegendItem } from "@/components/chart-legend";
import { priceBand, robustBaseline } from "@/lib/quant/robust";

/** Minimal dependency-free SVG charts. Always paired with an accessible text summary by the caller. */

export function Sparkline({ values: given, tone = "neutral", className }: { values: number[]; tone?: "neutral" | "warn" | "bad" | "ok"; className?: string }) {
  const gid = useId().replace(/:/g, "");
  const values = given.filter((v) => Number.isFinite(v));
  if (values.length < 2) return <span className="text-xs text-subtle">—</span>;
  // Shaded normal range from the earlier points (median ± 2 robust deviations).
  const base = robustBaseline(values.slice(0, -1)), band = base ? priceBand(base) : null;
  const w = 72, h = 24, min = Math.min(...values, ...(band ?? [])), max = Math.max(...values, ...(band ?? [])), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - ((v - min) / span) * (h - 4)}`).join(" ");
  const stroke = tone === "bad" ? "var(--color-bad)" : tone === "warn" ? "var(--color-warn)" : tone === "ok" ? "var(--color-ok)" : "var(--muted-foreground)";
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={cn("h-6 w-[72px]", className)} role="img" aria-label={`Trend over ${values.length} invoices`}>
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={stroke} stopOpacity="0.16" /><stop offset="100%" stopColor={stroke} stopOpacity="0.16" /></linearGradient></defs>
      {band && <rect x="0" width={w} y={h - 2 - ((band[1] - min) / span) * (h - 4)} height={((band[1] - band[0]) / span) * (h - 4)} fill="var(--muted-foreground)" fillOpacity="0.14" />}
      <polyline points={`0,${h} ${pts} ${w},${h}`} fill={`url(#${gid})`} stroke="none" />
      <polyline points={pts} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={w} cy={h - 2 - ((values[values.length - 1] - min) / span) * (h - 4)} r="2.25" fill={stroke} />
    </svg>
  );
}

export interface Point { label: string; value: number; flagged?: boolean; /** Exact invoice date for the hover tooltip, e.g. "14 Mar 2026" */ date?: string }

/** Normal range = mean ± one standard deviation (at least 3 points), floored at 5% of the mean so a flat history still shows a band. */
function normalRange(values: number[]): [number, number] | null {
  if (values.length < 3) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
  const half = Math.max(sd, mean * 0.05);
  return [mean - half, mean + half];
}

/** Linear-style area chart: emerald gradient fill, dashed normal-range band, and a crosshair tooltip with the exact invoice date and total. */
export function LineChart({ points: given, average, currency, ariaLabel }: { points: Point[]; average?: number | null; currency: string; ariaLabel: string }) {
  // Measure the container so the viewBox matches the rendered width: labels stay 12px on every screen.
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, "");
  const points = given.filter((p) => Number.isFinite(p.value));
  const { hidden, toggle } = useHidden();
  const hasPoints = points.length > 0; // the wrapper only exists once there are points, so observing has to start then
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el); setWidth(Math.round(el.clientWidth) || 480);
    return () => ro.disconnect();
  }, [hasPoints]);
  const W = Math.max(260, width), H = width < 420 ? 190 : 220, L = width < 420 ? 48 : 56, R = 14, T = 16, B = 30;
  if (points.length === 0) return null;
  const range = normalRange(points.map((p) => p.value));
  if (average != null && !Number.isFinite(average)) average = null;
  // The scale always covers every series, so hiding one never moves the others.
  const legend: LegendItem[] = [{ key: "total", label: "Invoice total", swatch: "bg-primary" }, ...(average ? [{ key: "average", label: "Average", swatch: "bg-foreground/40" }] : []), ...(range ? [{ key: "range", label: "Normal range", swatch: "bg-primary/20" }] : []), ...(points.some((p) => p.flagged) ? [{ key: "flagged", label: "Has findings", swatch: "bg-chart-3" }] : [])];
  const shown = (k: string) => !hidden.has(k);
  const vals = points.map((p) => p.value).concat(average ? [average] : []).concat(range ?? []);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo || hi || 1) * 0.15;
  const min = Math.max(0, lo - pad), max = hi + pad;
  // The band may reach below the plotted floor (a wide spread around a small mean): keep it inside the chart.
  const band = range ? [Math.max(range[0], min), Math.min(range[1], max)] : null;
  const x = (i: number) => L + (points.length === 1 ? (W - L - R) / 2 : (i / (points.length - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - (v - min) / (max - min || 1)) * (H - T - B);
  const ticks = [min, (min + max) / 2, max];
  const fmt = (v: number) => new Intl.NumberFormat("en-IE", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
  const fmtExact = (v: number) => new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(v);
  const line = points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
  const nearest = (clientX: number) => {
    const r = box.current?.getBoundingClientRect(); if (!r) return;
    const px = ((clientX - r.left) / r.width) * W;
    let best = 0; for (let i = 1; i < points.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setHover(best);
  };
  const hp = hover === null ? null : points[hover];
  return (
    <div ref={box} className="relative w-full" onPointerMove={(e) => nearest(e.clientX)} onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-pan-y" role="img" aria-label={ariaLabel}>
        <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.16" /><stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0.16" /></linearGradient></defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeOpacity="0.7" strokeDasharray="1 4" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="12" fill="var(--muted-foreground)" style={{ fontVariantNumeric: "tabular-nums" }}>{fmt(t)}</text>
          </g>
        ))}
        {band && shown("range") && <g><rect x={L} width={W - L - R} y={y(band[1])} height={Math.max(2, y(band[0]) - y(band[1]))} fill="var(--chart-1)" fillOpacity="0.07" /><line x1={L} x2={W - R} y1={y(band[1])} y2={y(band[1])} stroke="var(--chart-1)" strokeOpacity="0.45" strokeDasharray="4 4" /><line x1={L} x2={W - R} y1={y(band[0])} y2={y(band[0])} stroke="var(--chart-1)" strokeOpacity="0.45" strokeDasharray="4 4" /><text x={L + 6} y={y(band[1]) + 13} textAnchor="start" fontSize="12" fill="var(--muted-foreground)">Normal vendor range</text></g>}
        {average && shown("average") ? <line x1={L} x2={W - R} y1={y(average)} y2={y(average)} stroke="var(--foreground)" strokeDasharray="5 4" strokeOpacity="0.4" /> : null}
        {shown("total") && <><polygon fill={`url(#${gid})`} points={`${x(0)},${H - B} ${line} ${x(points.length - 1)},${H - B}`} />
        <polyline fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" points={line} /></>}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--muted-foreground)" strokeOpacity="0.6" strokeDasharray="3 3" />}
        {points.map((p, i) => (
          <g key={i}>
            {!shown(p.flagged ? "flagged" : "total") ? null : p.flagged ? <rect x={x(i) - 5} y={y(p.value) - 5} width="10" height="10" transform={`rotate(45 ${x(i)} ${y(p.value)})`} fill="var(--chart-3)" stroke="var(--card)" strokeWidth="1.5"><title>{`${p.date ?? p.label}: ${fmtExact(p.value)} (has findings)`}</title></rect>
              : <circle cx={x(i)} cy={y(p.value)} r={hover === i ? 5 : 3} fill="var(--chart-1)" stroke="var(--card)" strokeWidth="1.5"><title>{`${p.date ?? p.label}: ${fmtExact(p.value)}`}</title></circle>}
            {(points.length <= 8 || i % Math.ceil(points.length / 8) === 0) && <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="12" fill="var(--muted-foreground)">{p.label}</text>}
          </g>
        ))}
      </svg>
      <ChartLegend items={legend} hidden={hidden} onToggle={toggle} />
      {hp && hover !== null && (
        <div role="presentation" className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-lg border border-border/50 bg-popover px-2.5 py-1.5 text-xs shadow-md" style={{ left: `${Math.min(Math.max((x(hover) / W) * 100, 14), 86)}%` }}>
          <p className="text-muted-foreground">{hp.date ?? hp.label}</p>
          <p className="num font-semibold text-foreground">{fmtExact(hp.value)}{hp.flagged && shown("flagged") && <span className="ml-1.5 font-normal text-warn">flagged</span>}</p>
        </div>
      )}
    </div>
  );
}

/** Deterministic made-up history (never stored) so an empty chart can show what it will look like. */
export function sampleHistory(): Point[] {
  const totals = [118, 121, 119, 124, 122, 163, 125, 127];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug"];
  return totals.map((value, i) => ({ label: months[i], value, flagged: i === 5, date: `1 ${months[i]} 2026, sample` }));
}

/** Empty chart canvas: dotted grid, a ghost trend line and a one-click sample preview, so no screen on first launch feels dead. */
export function ChartEmpty({ title, children, onPreview, compact = false }: { title: string; children: React.ReactNode; onPreview?: () => void; compact?: boolean }) {
  return (
    <div className={cn("dot-grid relative grid place-items-center overflow-hidden rounded-xl border border-[var(--card-edge)] bg-card/40 px-4 text-center", compact ? "min-h-0 py-4" : "min-h-52 py-8")}>
      <svg aria-hidden viewBox="0 0 200 60" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-6 bottom-6 h-16 w-[calc(100%-3rem)] opacity-40"><path d="M0 44 C 25 40, 40 48, 62 34 S 110 30, 130 22 S 175 14, 200 8" fill="none" stroke="var(--chart-1)" strokeWidth="1.5" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" /></svg>
      <div className="relative max-w-sm">
        <span className={cn("mx-auto mb-3 place-items-center rounded-xl border border-border/50 bg-card text-muted-foreground", compact ? "hidden" : "grid size-10")}><LineChartIcon className="size-5" aria-hidden /></span>
        <p className={cn("font-heading font-semibold tracking-tight", compact ? "text-xs" : "text-sm")}>{title}</p>
        <p className={cn("mt-1 text-muted-foreground", compact ? "text-[11px] leading-snug" : "text-sm")}>{children}</p>
        {onPreview && <button type="button" onClick={onPreview} className={cn(compact ? "mt-2" : "mt-4", compact ? "h-8 text-xs" : "h-9 text-sm", "inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/50 bg-muted/60 px-3 font-medium transition-colors hover:border-primary/40 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]")}>Preview with sample history</button>}
      </div>
    </div>
  );
}
