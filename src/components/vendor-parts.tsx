"use client";
import { motion } from "framer-motion";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/cn";
import { fmtPct, type VendorInsight } from "@/lib/vendors/insights";
import { Badge } from "@/components/ui/badge";
import { useStill } from "@/lib/use-still";

const TONE = {
  bad: "border-bad-line bg-bad-bg text-bad",
  warn: "border-warn-line bg-warn-bg text-warn",
  ok: "border-ok-line bg-ok-bg text-ok",
  primary: "border-primary/20 bg-accent text-accent-foreground",
  neutral: "border-border bg-secondary text-muted-foreground",
} as const;
export type Tone = keyof typeof TONE;

export const attentionTone = (s: VendorInsight["attention"]): Tone =>
  s === "Needs review" ? "bad" : s === "Price increase" ? "warn" : s === "Stable" ? "ok" : "neutral";

export function ToneBadge({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: React.ReactNode }) {
  return <Badge variant="outline" className={cn(TONE[tone], className)}>{children}</Badge>;
}

export const AttentionPill = ({ value }: { value: VendorInsight["attention"] }) => <ToneBadge tone={attentionTone(value)}>{value}</ToneBadge>;

/** Signed % with an icon so direction is never colour-only. */
export function ChangeFigure({ pct, className }: { pct: number | null; limit?: number; className?: string }) {
  if (pct === null) return <span className={cn("text-muted-foreground", className)} title="Needs at least one earlier invoice in the same currency">—</span>;
  const Icon = pct >= 1 ? ArrowUpRight : pct <= -1 ? ArrowDownRight : Minus;
  const tone = pct > 0 ? "border-bad-line bg-bad-bg text-bad" : pct < 0 ? "border-ok-line bg-ok-bg text-ok" : "border-border bg-secondary text-muted-foreground";
  return (
    <span className={cn("num inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-sm font-semibold", tone, className)}>
      <Icon className="size-3.5" aria-hidden />{fmtPct(pct)}
    </span>
  );
}

/** Invoice-total sparkline that draws itself in. Flat series render as a midline; the latest point is marked. */
export function Spark({ values, currency, tone }: { values: number[]; currency: string; tone: "up" | "down" | "flat" }) {
  const reduce = useStill();
  const v = values.slice(-8);
  if (v.length < 2) return <span className="text-xs text-muted-foreground">Not enough history</span>;
  const w = 88, h = 28, pad = 4;
  const min = Math.min(...v), max = Math.max(...v), span = max - min;
  const y = (n: number) => (span === 0 ? h / 2 : h - pad - ((n - min) / span) * (h - pad * 2));
  const x = (i: number) => pad + (i / (v.length - 1)) * (w - pad * 2);
  const stroke = tone === "up" ? "#991b1b" : tone === "down" ? "#166534" : "#64748b";
  const f = (n: number) => new Intl.NumberFormat("en-IE", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" className="shrink-0" aria-label={`Last ${v.length} invoice totals, ${f(v[0])} to ${f(v[v.length - 1])}, range ${f(min)} to ${f(max)}`}>
      <motion.polyline points={v.map((n, i) => `${x(i)},${y(n)}`).join(" ")} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round"
        initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7, ease: "easeOut" }} />
      <motion.circle cx={x(v.length - 1)} cy={y(v[v.length - 1])} r="3" fill={stroke} stroke="#fff" strokeWidth="1.5"
        initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.6, type: "spring", stiffness: 400, damping: 20 }} />
    </svg>
  );
}

/** Fade/slide-in wrapper used to stagger page sections. Honours prefers-reduced-motion. */
export function Reveal({ children, delay = 0, className }: { children: React.ReactNode; delay?: number; className?: string }) {
  const reduce = useStill();
  return (
    <motion.div className={className} initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay, ease: "easeOut" }}>
      {children}
    </motion.div>
  );
}
