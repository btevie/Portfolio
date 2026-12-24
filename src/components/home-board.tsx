"use client";
/** Board cards: the trend line (Home), vendor cards (Vendors) and the half-ring breakdown (Outlook). */
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Plus } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { dedupeCopies, type VendorStats } from "@/lib/data/selectors";
import type { Currency } from "@/lib/types";
import { initials, sharePct } from "@/lib/format";
import { cn } from "@/lib/cn";
import { vendorHref } from "@/lib/private-ref";

const TINTS = ["bg-series-2/35", "bg-series-3/25", "bg-series-green/30", "bg-series-4/20", "bg-series-1/20"];
const SERIES = [
  { bg: "bg-series-1", stroke: "stroke-series-1" },
  { bg: "bg-series-2", stroke: "stroke-series-2" },
  { bg: "bg-series-3", stroke: "stroke-series-3" },
  { bg: "bg-series-4", stroke: "stroke-series-4" },
];

const label = "text-sm text-muted-foreground";

/** Vendors with real bills in `currency`, biggest spend first. Never adds two currencies together. */
function spendByVendor(stats: VendorStats[], currency: Currency) {
  return stats
    .map((s) => {
      const bills = dedupeCopies(s.invoices.filter((i) => i.currency === currency)).map((g) => g.invoice); // `s.unique` holds only the latest bill's currency
      return { id: s.vendor.id, name: s.vendor.name, bills: bills.length, total: bills.reduce((a, i) => a.plus(i.total), D(0)) };
    })
    .filter((v) => v.bills > 0)
    .sort((a, b) => b.total.cmp(a.total));
}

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
          {change !== null && <p className="num mt-2 inline-flex items-center gap-1 rounded-md bg-chip px-2 py-1 text-xs font-medium text-chip-ink">{change > 0 ? "+" : ""}{change}%<Arrow className="size-3.5" aria-hidden /><span className="sr-only">from the month before</span></p>}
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

export function VendorCards({ stats, currency }: { stats: VendorStats[]; currency: Currency }) {
  const all = spendByVendor(stats, currency);
  const total = all.reduce((a, v) => a.plus(v.total), D(0));
  if (!all.length) return null;
  return (
    <section aria-label="Spend by vendor" className="board-card">
      <div className="flex items-center justify-between">
        <p className={label}>Vendor list</p>
        <Link href="/vendors" aria-label="All vendors" className="-m-2.5 grid size-11 place-items-center"><span className="grid size-6 place-items-center rounded-md bg-series-1 text-white"><Plus className="size-4" aria-hidden /></span></Link>
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-3">
        {all.slice(0, 4).map((v, i) => (
          <li key={v.id} className="min-w-0">
            <Link href={vendorHref(v.id)} className="block h-full rounded-xl border border-border p-3">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">{v.name}</span>
                <span aria-hidden className={cn("grid size-7 shrink-0 place-items-center rounded-full text-[0.625rem] font-semibold", TINTS[i % TINTS.length])}>{initials(v.name)}</span>
              </span>
              <span className="num mt-3 block text-lg font-semibold break-words">{formatMoney(v.total, currency)}</span>
              <span className="num block text-xs text-ok">{sharePct(total.gt(0) ? v.total.div(total).toNumber() : 0)} of spend</span>
              <span className="mt-2 block text-xs text-muted-foreground">{v.bills} bill{v.bills === 1 ? "" : "s"}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/invoices/new" className="mt-4 flex h-12 items-center justify-center rounded-full bg-[var(--btn-blue,var(--primary))] text-sm font-medium text-[var(--btn-blue-fg,var(--primary-foreground))] hover:brightness-95">Add new bill</Link>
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

