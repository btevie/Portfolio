"use client";
import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CountUp } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { cn } from "@/lib/cn";
import { percentSplit, type Sub } from "@/lib/subs/engine";

export const CAT_LABEL: Record<string, string> = { subscription: "Subscriptions", general: "General", telecom: "Telecom", utility: "Utilities", medical: "Medical", manual: "Added by hand", other: "Other" };
export const catLabel = (c: string) => CAT_LABEL[c] ?? c.charAt(0).toUpperCase() + c.slice(1);

const money = (n: number, c: string) => formatMoney(n, c as never);
const EASE = [0.16, 1, 0.3, 1] as const;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A name-coloured tile instead of a logo: nothing is fetched from outside, so the list of what you pay for stays on this device. */
export function Mono({ name, size = 40, className }: { name: string; size?: number; className?: string }) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const letters = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
  return (
    <span aria-hidden style={{ width: size, height: size, ["--h" as string]: h, fontSize: size * 0.36 }}
      className={cn("inline-grid shrink-0 place-items-center rounded-xl font-heading font-semibold select-none bg-[oklch(0.92_0.05_var(--h))] text-[oklch(0.38_0.09_var(--h))] dark:bg-[oklch(0.34_0.06_var(--h))] dark:text-[oklch(0.88_0.08_var(--h))]", className)}>{letters}</span>
  );
}

/** "In December you have 7 subscriptions renewing, €124.25 total", with the two figures picked out. */
export function MonthHero({ year, month, count, total, currency, onMove }: { year: number; month: number; count: number; total: number; currency: string; onMove: (d: -1 | 1) => void }) {
  const nav = "inline-grid size-11 place-items-center rounded-full border border-line text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <section aria-label="This month" className="mb-4 rounded-2xl bg-card px-5 pt-3 pb-5 sm:px-7 sm:pt-4 sm:pb-6">
      <div className="-mb-1 flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{MONTHS[month]} {year}</p>
        <div className="flex gap-2">
          <button type="button" className={nav} aria-label="Previous month" onClick={() => onMove(-1)}><ChevronLeft className="size-4" aria-hidden /></button>
          <button type="button" className={nav} aria-label="Next month" onClick={() => onMove(1)}><ChevronRight className="size-4" aria-hidden /></button>
        </div>
      </div>
      {count === 0
        ? <p className="font-heading text-lg leading-[1.2] font-medium tracking-tight text-balance sm:text-2xl">Nothing renews in {MONTHS[month]}.</p>
        : <p className="max-w-[26ch] font-heading text-lg leading-[1.25] font-medium tracking-[-0.02em] text-balance text-muted-foreground sm:max-w-[40ch] sm:text-2xl sm:leading-[1.2]">
            In {MONTHS[month]} you have <strong className="font-semibold text-primary tabular-nums"><CountUp value={count} /> {count === 1 ? "subscription" : "subscriptions"}</strong> renewing, <strong className="font-semibold text-primary tabular-nums"><CountUp value={total} format={(n) => money(n, currency)} /> total</strong>.
          </p>}
    </section>
  );
}

const TONES = ["var(--chart-1)", "var(--chart-3)", "var(--chart-4)", "var(--chart-2)", "var(--chart-5)"];

/** Spend by kind of plan: a ring that draws once, and the same numbers as a ranked list so nothing depends on colour alone. */
export function Donut({ data, currency, active, onPick }: { data: { category: string; monthly: number }[]; currency: string; active?: string | null; onPick?: (category: string) => void }) {
  const reduce = useReducedMotion();
  const [on, setOn] = useState<number | null>(null);
  const rows = data.length > 5 ? [...data.slice(0, 4), { category: "other", monthly: data.slice(4).reduce((a, d) => a + d.monthly, 0) }] : data;
  const total = rows.reduce((a, r) => a + r.monthly, 0);
  const pct = percentSplit(rows.map((r) => r.monthly));
  const R = 70, C = 2 * Math.PI * R, GAP = rows.length > 1 ? 5 : 0;
  const starts = rows.map((_, i) => rows.slice(0, i).reduce((a, r) => a + r.monthly, 0));
  return (
    <div className="grid items-center gap-6 sm:grid-cols-[11rem_1fr]">
      <div className="relative mx-auto size-44" role="img" aria-label={`Monthly cost by kind of plan: ${rows.map((r, i) => `${catLabel(r.category)} ${pct[i]} percent`).join(", ")}`}>
        <svg viewBox="0 0 176 176" className="size-full -rotate-90">
          <circle cx="88" cy="88" r={R} fill="none" strokeWidth="14" className="stroke-muted" />
          {rows.map((r, i) => {
            const len = Math.max(0, (r.monthly / total) * C - GAP), off = -(starts[i] / total) * C;
            return <motion.circle key={r.category} cx="88" cy="88" r={R} fill="none" strokeWidth="14" strokeLinecap="round" stroke={TONES[i % TONES.length]} strokeDashoffset={off}
              initial={reduce ? false : { strokeDasharray: `0 ${C}` }} animate={{ strokeDasharray: `${len} ${C - len}`, opacity: on === null || on === i ? 1 : 0.25 }}
              transition={{ strokeDasharray: { duration: 0.7, delay: i * 0.06, ease: EASE }, opacity: { duration: 0.12 } }} />;
          })}
        </svg>
        <div className="absolute inset-0 grid place-content-center text-center">
          <p className="num font-heading text-xl font-semibold tracking-tight">{money(on === null ? total : rows[on].monthly, currency)}</p>
          <p className="text-xs text-muted-foreground">{on === null ? "a month" : catLabel(rows[on].category)}</p>
        </div>
      </div>
      <ul className="space-y-1" onMouseLeave={() => setOn(null)}>
        {rows.map((r, i) => (
          <li key={r.category}>
            <button type="button" aria-pressed={active === r.category} disabled={r.category === "other"} onClick={() => onPick?.(r.category)} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} className={cn("flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", active === r.category && "bg-muted font-semibold")}>
              <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: TONES[i % TONES.length] }} />
              <span className="flex-1">{catLabel(r.category)}</span>
              <span className="num text-muted-foreground">{pct[i]}%</span>
              <span className="num w-24 text-right font-medium">{money(r.monthly, currency)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A month grid. Each day shows up to three dots and a +N; a green wash deepens on heavy days. Tap a day for its charges. */
export function MonthGrid({ year, month, today, items, cutoffs = [], currency, selected, onSelect }: { year: number; month: number; today: string; items: { date: string; sub: Sub }[]; cutoffs?: { date: string; sub: Sub; renews: string }[]; currency: string; selected: string | null; onSelect: (d: string | null) => void }) {
  const first = new Date(Date.UTC(year, month, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const byDay = new Map<string, Sub[]>();
  for (const it of items) byDay.set(it.date, [...(byDay.get(it.date) ?? []), it.sub]);
  const cutByDay = new Map<string, { sub: Sub; renews: string }[]>();
  for (const c of cutoffs) cutByDay.set(c.date, [...(cutByDay.get(c.date) ?? []), c]);
  const max = Math.max(1, ...[...byDay.values()].map((l) => l.reduce((a, s) => a + s.amount, 0)));
  const monthSum = items.reduce((a, r) => a + r.sub.amount, 0);
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${year}-${String(month + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`)];
  return (
    <div>
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground" aria-hidden>{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}</div>
      <div role="grid" aria-label={`${MONTHS[month]} ${year} renewals`} className="grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <span key={`x${i}`} role="presentation" />;
          const list = byDay.get(d) ?? [];
          const cuts = cutByDay.get(d) ?? [];
          const sum = list.reduce((a, s) => a + s.amount, 0);
          const heavy = list.length > 0 && monthSum > 0 && sum / monthSum >= 0.35;
          const wash = list.length ? Math.round(8 + (sum / max) * 24) : 0;
          const isToday = d === today, isSel = d === selected;
          return (
            <button key={d} type="button" role="gridcell" aria-selected={isSel} onClick={() => onSelect(isSel ? null : d)}
              aria-label={`${MONTHS[month]} ${Number(d.slice(8))}${isToday ? ", today" : ""}${list.length ? `: ${list.map((s) => `${s.name} ${money(s.amount, s.currency)}`).join(", ")}${heavy ? ", a heavy day" : ""}` : ", nothing renews"}${cuts.length ? `. Last day to cancel ${cuts.map((c) => c.sub.name).join(", ")}` : ""}`}
              style={wash ? { backgroundColor: `color-mix(in oklch, var(--primary) ${wash}%, transparent)` } : undefined}
              className={cn("relative flex h-14 min-h-11 flex-col sm:h-16 items-center justify-between rounded-xl p-1 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring", !list.length && "text-muted-foreground hover:bg-muted", heavy && "border-b-[3px] border-warn", isToday && "ring-[1.5px] ring-foreground", isSel && "!bg-selected !text-background")}>
              <span className="num leading-none font-medium">{Number(d.slice(8))}</span>
              <span className="flex h-3 items-center gap-0.5" aria-hidden>
                {list.slice(0, 3).map((s) => <span key={s.key} className={cn("size-1.5 rounded-full", isSel ? "bg-background" : s.trialEnds === d ? "bg-warn" : "bg-primary")} />)}
                {cuts.slice(0, Math.max(0, 3 - list.length)).map((c) => <span key={`c${c.sub.key}`} className={cn("size-1.5 rounded-full ring-[1.5px]", isSel ? "ring-background" : "ring-warn")} />)}
                {list.length + cuts.length > 3 && <span className="text-[9px] leading-none">+{list.length + cuts.length - 3}</span>}
              </span>
            </button>
          );
        })}
      </div>
      {selected && (
        <motion.div key={selected} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: EASE }} className="mt-3 rounded-xl bg-muted p-4" role="status">
          <p className="mb-2 text-sm font-semibold">{MONTHS[month]} {Number(selected.slice(8))}</p>
          {(byDay.get(selected) ?? []).length === 0 && (cutByDay.get(selected) ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Nothing renews this day.</p> : (<>
            <ul className="space-y-2">{(byDay.get(selected) ?? []).map((s) => <li key={s.key} className="flex items-center gap-3 text-sm"><Mono name={s.name} size={32} /><span className="flex-1 truncate">{s.name}</span><span className="num font-medium">{money(s.amount, s.currency)}</span></li>)}</ul>
          {(cutByDay.get(selected) ?? []).map((c) => <p key={c.sub.key} className="mt-2 text-sm"><strong className="text-warn">Last day to cancel</strong> {c.sub.name}, which renews {c.renews.slice(8)} {MONTHS[Number(c.renews.slice(5, 7)) - 1].slice(0, 3)}{c.sub.noticeAssumed ? ` (assumes ${c.sub.noticeDays} days notice)` : ""}.</p>)}
          </>)}
        </motion.div>
      )}
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span><span aria-hidden className="mr-1 inline-block size-1.5 rounded-full bg-primary" />Renews</span><span><span aria-hidden className="mr-1 inline-block size-1.5 rounded-full ring-[1.5px] ring-warn" />Last day to cancel</span><span><span aria-hidden className="mr-1 inline-block h-0.5 w-3 bg-warn align-middle" />Heavy day, over a third of the month</span></p>
      <p className="sr-only">{currency}</p>
    </div>
  );
}
