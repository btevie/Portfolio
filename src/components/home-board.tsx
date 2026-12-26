"use client";
/** Board cards: the trend line (Home) and the half-ring breakdown (Outlook). */
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import type { Currency } from "@/lib/types";
import { cn } from "@/lib/cn";

const SERIES = [
  { bg: "bg-series-1", stroke: "stroke-series-1" },
  { bg: "bg-series-2", stroke: "stroke-series-2" },
  { bg: "bg-series-3", stroke: "stroke-series-3" },
  { bg: "bg-series-4", stroke: "stroke-series-4" },
];

const label = "text-sm text-muted-foreground";

export function TrendCard({ title, months, pick, currency, tone, children }: { title: string; months: { label: string; total: number; flagged: number }[]; pick: "total" | "flagged"; currency: Currency; tone: "yellow" | "green"; children?: ReactNode }) {
  // Months before the first bill are not zero spend, only no history.
  const first = months.findIndex((m) => m.total !== 0);
  const known = first > 0 ? months.slice(first) : months;
  const values = known.map((m) => m[pick]);
  const last = values[values.length - 1] ?? 0, before = values[values.length - 2] ?? 0;
  const change = before > 0 ? Math.round(((last - before) / before) * 100) : null;
  const peak = Math.max(...values, 1);
  const pts = values.map((v, i) => `${values.length > 1 ? (i / (values.length - 1)) * 100 : 100},${46 - (v / peak) * 42}`);
  if (pts.length === 1) pts.unshift(`0,${pts[0].split(",")[1]}`);
  const colour = tone === "yellow" ? "text-series-2" : "text-series-green";
  const Arrow = (change ?? 0) < 0 ? ArrowDownRight : ArrowUpRight;
  return (
    <section aria-label={title} className="board-card text-center">
      <p className={label}>{title}{known.length > 0 && <span className="ml-1.5 text-xs">{known[known.length - 1].label} · {currency}</span>}</p>
      <div className="mt-2 flex flex-col items-center gap-3">
        <div className="min-w-0">
          <p className="num text-2xl font-semibold">{formatMoney(last.toFixed(2), currency)}</p>
          {change !== null && <p className="num mt-2 inline-flex items-center gap-1 rounded-md bg-chip px-2 py-1 text-xs font-medium text-chip-ink">{change > 0 ? "+" : ""}{change}%<Arrow className="size-3.5" aria-hidden /><span className="ml-0.5 font-normal">vs {known[known.length - 2]?.label}</span></p>}
        </div>
        <svg viewBox="0 0 100 48" preserveAspectRatio="none" aria-hidden className={cn("h-16 w-full", colour)}>
          <defs><linearGradient id={`fade-${pick}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity="0.35" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
          <polygon points={`0,48 ${pts.join(" ")} 100,48`} fill={`url(#fade-${pick})`} />
          <polyline points={pts.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
      </div>
      {children}
    </section>
  );
}

/** Full ring: each vendor's share of the possible overcharge. Decoration for the ranked list under it, which carries the names and figures. */
export function Gauge({ parts, total }: { parts: { name: string; amount: ReturnType<typeof D> }[]; total: string }) {
  const sum = parts.reduce((a, p) => a.plus(p.amount), D(0));
  const shares = parts.map((p) => (sum.gt(0) ? p.amount.div(sum).toNumber() * 100 : 0));
  return (
    <div className="relative mx-auto mb-3 max-w-56">
      <svg viewBox="0 0 200 200" aria-hidden className="block w-full -rotate-90">
        {shares.map((share, i) => {
          const offset = shares.slice(0, i).reduce((a, n) => a + n, 0);
          const whole = parts.length === 1; // no dashes, so there is no seam anywhere on the circle
          return <circle key={parts[i].name} cx="100" cy="100" r="88" pathLength={100} fill="none" strokeWidth="18" className={SERIES[i].stroke} strokeDasharray={whole ? undefined : `${share} 200`} strokeDashoffset={whole ? undefined : -offset} />;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <p className="text-xs text-muted-foreground">Total to review</p>
        <p className="num text-2xl font-semibold">{total}</p>
      </div>
    </div>
  );
}

