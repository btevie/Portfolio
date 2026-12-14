"use client";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Lightbulb, Plus, Repeat, TrendingUp, Wifi, Zap, HeartPulse, Tv } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { cn } from "@/lib/cn";
import { percentSplit } from "@/lib/subs/engine";
import { catLabel, MONTHS } from "./visuals";

/**
 * The "budget app" look for Subscriptions: a month pill, one big ring, soft pastel envelope tiles with a wave fill,
 * a runway of daily bars and a black pill button. Colours come only from the Overbill tokens (lavender, marigold, mint, blue).
 */
const money = (n: number, c: string) => formatMoney(n, c as never);
export const TONES = ["var(--chart-1)", "var(--chart-3)", "var(--chart-4)", "var(--chart-2)", "var(--chart-5)"];
const tint = (tone: string, pct: number) => `color-mix(in oklch, ${tone} ${pct}%, var(--card))`;
const EASE = [0.16, 1, 0.3, 1] as const;
const CAT_ICON: Record<string, typeof Repeat> = { subscription: Tv, telecom: Wifi, utility: Zap, medical: HeartPulse };

/** "€42.60" with the cents small and grey, as the big figures in the reference. */
export function BigMoney({ value, currency, className }: { value: number; currency: string; className?: string }) {
  const s = money(value, currency);
  const m = s.match(/^(.*?)([.,]\d{2})(\D*)$/);
  if (!m) return <span className={cn("num", className)}>{s}</span>;
  return <span className={cn("num", className)}>{m[1]}<span className="text-[0.55em] font-medium text-muted-foreground">{m[2]}</span>{m[3]}</span>;
}

/** Rounded month selector with arrows either side: the calendar-and-chevron pill. */
export function MonthPill({ year, month, onMove }: { year: number; month: number; onMove: (d: -1 | 1) => void }) {
  const nav = "inline-grid size-9 shrink-0 place-items-center rounded-full border border-line bg-card text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div className="flex items-center gap-2" aria-label="Month">
      <button type="button" className={nav} aria-label="Previous month" onClick={() => onMove(-1)}><ChevronLeft className="size-4" aria-hidden /></button>
      <p className="flex min-h-9 flex-1 items-center justify-center gap-2 rounded-full bg-muted/70 px-4 text-sm font-medium" aria-live="polite">
        <CalendarDays className="size-4" aria-hidden />{MONTHS[month]} {year}<ChevronDown className="size-4 text-muted-foreground" aria-hidden />
      </p>
      <button type="button" className={nav} aria-label="Next month" onClick={() => onMove(1)}><ChevronRight className="size-4" aria-hidden /></button>
    </div>
  );
}

/** One thick ring, the figure in the middle, an idea button on the left and an add button on the right. */
export function RingHero({ fraction, label, value, sub, currency, onIdea, onAdd, ideaLabel, addLabel }: { fraction: number; label: string; value: number; sub: string; currency: string; onIdea: () => void; onAdd: () => void; ideaLabel: string; addLabel: string }) {
  const reduce = useReducedMotion();
  const f = Math.min(1, Math.max(0, fraction));
  const round = "grid size-9 shrink-0 place-items-center rounded-full border border-line bg-card text-foreground shadow-[var(--shadow-sm)] transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div className="flex items-center justify-center gap-3 sm:gap-6">
      <button type="button" data-haptic="light" aria-label={ideaLabel} onClick={onIdea} className={round}><Lightbulb className="size-5" aria-hidden /></button>
      <div className="relative size-32 shrink-0 sm:size-40" role="img" aria-label={`${label}: ${money(value, currency)}. ${sub}`}>
        <svg viewBox="0 0 120 120" className="size-full -rotate-90">
          <circle cx="60" cy="60" r="50" fill="none" strokeWidth="11" className="stroke-foreground/10" />
          <motion.circle cx="60" cy="60" r="50" fill="none" strokeWidth="11" strokeLinecap="round" pathLength={100} stroke="var(--primary)"
            initial={reduce ? false : { strokeDasharray: "0 100" }} animate={{ strokeDasharray: `${f * 100} ${100 - f * 100}` }} transition={{ duration: 0.8, ease: EASE }} />
        </svg>
        <div className="absolute inset-0 grid place-content-center px-4 text-center sm:px-6">
          <p className="text-[11px] leading-tight text-muted-foreground sm:text-xs">{label}</p>
          <BigMoney value={value} currency={currency} className="font-heading text-xl font-semibold tracking-tight sm:text-3xl" />
          <p className="num mt-0.5 hidden text-xs text-muted-foreground sm:block">{sub}</p>
        </div>
      </div>
      <button type="button" data-haptic="light" aria-label={addLabel} onClick={onAdd} className={round}><Plus className="size-5" aria-hidden /></button>
    </div>
  );
}

/** A small ring with the share in the middle and the name below, like the category rings. Tap to focus the list on it. */
export function MiniRings({ rows, active, onPick }: { rows: { category: string; monthly: number }[]; active: string | null; onPick: (c: string) => void }) {
  const shown = rows.slice(0, 5);
  const pct = percentSplit(shown.map((r) => r.monthly));
  if (!shown.length) return null;
  return (
    <ul className="mt-2 flex flex-wrap justify-center gap-x-3 gap-y-1">
      {shown.map((r, i) => (
        <li key={r.category} className="w-[4.5rem]">
          <button type="button" data-haptic="light" aria-pressed={active === r.category} onClick={() => onPick(r.category)} className="group flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-2xl p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className={cn("relative grid size-10 place-items-center rounded-full transition-transform group-active:scale-95", active === r.category && "ring-2 ring-primary ring-offset-2 ring-offset-card")}>
              <svg viewBox="0 0 40 40" className="absolute inset-0 size-full -rotate-90" aria-hidden>
                <circle cx="20" cy="20" r="16" fill="none" strokeWidth="3.5" className="stroke-foreground/10" />
                <circle cx="20" cy="20" r="16" fill="none" strokeWidth="3.5" strokeLinecap="round" pathLength={100} stroke={TONES[i % TONES.length]} strokeDasharray={`${Math.max(pct[i], 3)} 100`} />
              </svg>
              <span className="num relative text-xs font-semibold">{pct[i]}%</span>
            </span>
            <span className="text-xs text-muted-foreground">{catLabel(r.category)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Safe-to-spend style card: a big figure, a calm status line and a runway of daily bars. */
export function Runway({ days, headline, status, caption, currency, total, startLabel, endLabel }: { days: { date: string; amount: number; today: boolean }[]; headline: number; status: ReactNode; caption: string; currency: string; total: number; startLabel: string; endLabel: string }) {
  const max = Math.max(1, ...days.map((d) => d.amount));
  return (
    <section aria-label="Next charge and runway" className="rounded-3xl bg-card p-3 shadow-[var(--shadow-sm)]">
      <p className="text-xs text-muted-foreground">{caption}</p>
      <BigMoney value={headline} currency={currency} className="block font-heading text-2xl font-semibold tracking-tight" />
      <p className="mt-2 flex items-center gap-2 text-sm"><span aria-hidden className="size-2 rounded-full bg-ok" />{status}</p>
      <div className="mt-2 rounded-2xl border border-[var(--hairline)] bg-muted/50 p-2.5">
        <p className="flex items-baseline justify-between gap-3 text-sm font-medium"><span>Runway, next 30 days</span><span className="num text-muted-foreground">{money(total, currency)} due</span></p>
        <ol className="mt-1.5 flex h-7 items-end gap-[3px]" aria-label="Charges per day">
          {days.map((d) => (
            <li key={d.date} title={d.amount ? `${d.date}: ${money(d.amount, currency)}` : d.date} className={cn("min-w-0 flex-1 rounded-full", d.today ? "bg-primary" : d.amount ? "bg-foreground/70" : "bg-foreground/10")} style={{ height: `${d.amount ? 22 + (d.amount / max) * 78 : 10}%` }} />
          ))}
        </ol>
        <p className="mt-1.5 flex justify-between text-xs text-muted-foreground"><span>{startLabel}</span><span className="font-medium text-primary">Today</span><span>{endLabel}</span></p>
      </div>
    </section>
  );
}

/** Pastel tile: icon circle, share, name, big amount, and a wave that fills up to the share. */
export function EnvelopeTile({ category, monthly, total, pct, tone, active, onPick, currency }: { category: string; monthly: number; total: number; pct: number; tone: string; active: boolean; onPick: () => void; currency: string }) {
  const Icon = CAT_ICON[category] ?? Repeat;
  const fill = Math.min(88, Math.max(14, pct));
  return (
    <button type="button" data-haptic="light" aria-pressed={active} onClick={onPick} aria-label={`${catLabel(category)}: ${money(monthly, currency)} a month, ${pct} percent`}
      className={cn("relative isolate flex min-h-20 w-full border border-[var(--card-edge)] cursor-pointer flex-col overflow-hidden rounded-3xl p-2.5 text-left outline-none transition-transform active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring", active && "ring-2 ring-primary")} style={{ background: tint(tone, 9) }}>
      <span aria-hidden className="absolute inset-x-0 bottom-0 -z-10" style={{ height: `${fill}%`, background: tint(tone, 24) }}>
        <svg viewBox="0 0 120 8" preserveAspectRatio="none" className="absolute inset-x-0 bottom-full h-2 w-full" style={{ fill: tint(tone, 24) }}><path d="M0 8 C 15 0, 30 8, 45 4 S 75 0, 90 4 S 110 8, 120 3 V8 Z" /></svg>
      </span>
      <span className="flex items-start justify-between">
        <span className="grid size-7 place-items-center rounded-full text-white" style={{ background: tone }}><Icon className="size-4" aria-hidden /></span>
        <span className="num text-sm text-muted-foreground">{pct}%</span>
      </span>
      <span className="mt-auto pt-1">
        <span className="block truncate text-xs font-medium sm:text-sm">{catLabel(category)}</span>
        <BigMoney value={monthly} currency={currency} className="block font-heading text-base font-semibold tracking-tight sm:text-xl" />
        <span className="num hidden text-xs text-muted-foreground sm:block">of {money(total, currency)} a month</span>
      </span>
    </button>
  );
}

/** A tinted info card with a square icon tile, like "Overview" and "Expense summary". */
export function InsightTile({ title, lines, big, icon, tone = "var(--chart-1)" }: { title: string; lines: ReactNode; big: ReactNode; icon?: ReactNode; tone?: string }) {
  return (
    <section aria-label={title} className="rounded-3xl bg-card p-3 shadow-[var(--shadow-sm)]">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Lightbulb className="size-4 text-muted-foreground" aria-hidden />{title}</h2>
      <p className="mt-1 hidden text-sm text-muted-foreground sm:block">{lines}</p>
      <div className="mt-1.5 flex items-center gap-3 rounded-2xl border border-[var(--hairline)] px-3 py-1.5" style={{ background: tint(tone, 14) }}>
        <span className="hidden size-9 shrink-0 place-items-center rounded-xl text-primary sm:grid" aria-hidden>{icon ?? <TrendingUp className="size-6" />}</span>
        <div className="min-w-0">{big}</div>
      </div>
    </section>
  );
}

/** Full-width black pill, the single main action under a list. */
export function BlackPill({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" data-haptic="light" onClick={onClick} className="mt-2 flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-foreground px-6 text-base font-semibold text-background transition-transform active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">{children}</button>;
}
