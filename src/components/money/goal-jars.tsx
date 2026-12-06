"use client";
import { useState } from "react";
import { CalendarDays, Minus, PiggyBank, Plus, Trash2 } from "lucide-react";
import { Button, Card, Field, fieldClass, SectionHeader } from "@/components/ui";
import { D, Decimal, formatMoney } from "@/lib/audit/money";
import { daysBetween, parseISO } from "@/lib/audit/normalize";
import { today } from "@/lib/data/selectors";
import { goalProgress } from "@/lib/money/engine";
import { moneyActions } from "@/lib/money/store";
import { sweepLeft, type SweepEvent } from "@/lib/money/sweep";
import { notify } from "@/lib/toast";
import type { Currency } from "@/lib/types";
import { useMoney } from "./use-money";
import { JAR_COLORS, tint, Wave } from "./visuals";

const m = (v: string, c: string) => formatMoney(v, c as Currency);
const fmtLong = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const AMT = /^\d{1,9}(\.\d{1,2})?$/;
const KIND: Record<SweepEvent["kind"], string> = { cancelled: "Subscription cancelled", negotiated: "Bill negotiated lower", refund: "Dispute refund won" };

/** Money you kept, waiting to be moved into a jar with one tap. Each event can only be swept once. */
export function SweepList({ goalId, compact = false }: { goalId?: string; compact?: boolean }) {
  const { toSweep, money } = useMoney();
  const goals = money.goals;
  if (!toSweep.length) return compact ? null : <p className="py-4 text-sm text-muted-foreground">Nothing to sweep yet. Cancel a plan, negotiate a bill or win a dispute and the money shows up here.</p>;
  return (
    <ul className="divide-y divide-line" aria-label="Saved money to sweep">
      {toSweep.map((e) => {
        const jars = goals.filter((g) => g.currency === e.currency), target = jars.find((g) => g.id === goalId) ?? jars[0];
        const left = sweepLeft(e, money.swept);
        return (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0"><p className="text-sm font-medium">{e.label}</p><p className="text-xs text-muted-foreground">{KIND[e.kind]}{e.kind === "cancelled" ? " · one billing period" : e.kind === "negotiated" ? " · one month" : ""}</p></div>
            <div className="flex items-center gap-2"><span className="num font-semibold text-ok">{m(left, e.currency)}</span>
              <Button type="button" variant="primary" disabled={!target} title={target ? `Move into ${target.name}` : `Make a ${e.currency} jar first`} data-testid="sweep"
                onClick={() => { const moved = target && moneyActions.sweep(e, target.id); if (moved) notify({ message: `${m(moved, e.currency)} swept into ${target!.name}` }); }}>Sweep saved money</Button></div>
          </li>
        );
      })}
    </ul>
  );
}


const STEP = 25;
const addMonths = (iso: string, n: number): string => { const d = new Date(`${iso}T00:00:00Z`), day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d.toISOString().slice(0, 10); };
const span = (months: number) => { const y = Math.floor(months / 12), mo = months % 12; return [y ? `${y}y` : "", mo ? `${mo}m` : ""].filter(Boolean).join(" ") || "1m"; };

/** Pick a target and a monthly amount (or a date) and see how long it takes. Exact cents; nothing is invented. */
function GoalPlanner() {
  const { money, currency } = useMoney();
  const day = today();
  const [v, setV] = useState({ name: "", target: "", monthly: "125", by: "" });
  const [msg, setMsg] = useState("");
  const target = v.target.replace(",", "."), monthly = v.monthly.replace(",", ".");
  const okTarget = AMT.test(target) && Number(target) > 0, okMonthly = AMT.test(monthly) && Number(monthly) > 0;
  const months = okTarget && okMonthly ? Math.max(1, D(target).div(D(monthly)).ceil().toNumber()) : null;
  const byDays = v.by && parseISO(v.by) !== null ? daysBetween(parseISO(day) ?? 0, parseISO(v.by) ?? 0) : null;
  const needMonths = byDays !== null && byDays > 0 ? Math.max(1, Math.ceil(byDays / 30.4375)) : null;
  const needed = okTarget && needMonths ? D(target).div(needMonths).toDecimalPlaces(2, Decimal.ROUND_UP).toFixed(2) : null;
  const bump = (by: number) => setV({ ...v, monthly: Math.max(STEP, (okMonthly ? Number(monthly) : 0) + by).toFixed(0) });
  const paydayMonthly = !money.payday || money.payday.cadence === "monthly";
  function create() {
    if (!v.name.trim()) return setMsg("Name the jar.");
    if (!okTarget) return setMsg("Enter how much you want to save in total.");
    moneyActions.addGoal({ name: v.name.trim(), target: Number(target).toFixed(2), currency, ...(okMonthly && paydayMonthly ? { setAside: Number(monthly).toFixed(2) } : {}) });
    setV({ name: "", target: "", monthly: v.monthly, by: "" }); setMsg("Jar created.");
  }
  return (
    <Card className="rounded-3xl" data-testid="goal-planner">
      <div className="space-y-5 p-5 sm:p-6">
        <div><h2 className="font-heading text-lg font-semibold">How much do you want to save in total?</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="What are you saving for?" htmlFor="gp-name"><input id="gp-name" className={fieldClass} maxLength={60} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
            <Field label={`Total to save (${currency})`} htmlFor="gp-target"><input id="gp-target" inputMode="decimal" className={fieldClass} value={v.target} onChange={(e) => setV({ ...v, target: e.target.value })} /></Field>
          </div></div>
        <div className="text-center">
          <p className="text-sm font-semibold">Monthly contribution</p>
          <div className="mt-2 flex items-center justify-center gap-5">
            <button type="button" aria-label={`Save ${STEP} less a month`} className="grid size-11 cursor-pointer place-items-center rounded-full border border-border text-primary hover:bg-muted" onClick={() => bump(-STEP)}><Minus className="size-5" aria-hidden /></button>
            <input aria-label="Monthly contribution" inputMode="decimal" className="num w-44 border-0 [font-size:3rem!important] bg-transparent text-center font-heading font-semibold text-primary outline-none" style={{ fontSize: "3rem", lineHeight: 1.1 }} value={v.monthly} onChange={(e) => setV({ ...v, monthly: e.target.value })} />
            <button type="button" aria-label={`Save ${STEP} more a month`} className="grid size-11 cursor-pointer place-items-center rounded-full border border-border text-primary hover:bg-muted" onClick={() => bump(STEP)}><Plus className="size-5" aria-hidden /></button>
          </div>
          <p className="mt-2 text-sm text-muted-foreground" data-testid="goal-plan">{months ? <>I&apos;ll save <strong className="text-foreground">{m(Number(monthly).toFixed(2), currency)}</strong> every month for <strong className="text-foreground">{span(months)}</strong>, with an end date of <strong className="text-foreground">{fmtLong(addMonths(day, months))}</strong>.</> : "Enter a total and a monthly amount to see the end date."}</p>
        </div>
        <div className="flex flex-wrap items-end justify-center gap-3 rounded-2xl bg-muted/50 p-4">
          <Field label="Or: when do you need this by?" htmlFor="gp-by"><span className="relative block"><CalendarDays className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-primary" aria-hidden /><input id="gp-by" type="date" className={`${fieldClass} pl-9`} value={v.by} onChange={(e) => setV({ ...v, by: e.target.value })} /></span></Field>
          {needed && <button type="button" className="min-h-11 cursor-pointer rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground" onClick={() => setV({ ...v, monthly: needed })}>Use {m(needed, currency)} a month</button>}
          {v.by && !needed && <p className="text-sm text-muted-foreground">Pick a date in the future.</p>}
        </div>
        {!paydayMonthly && <p className="text-xs text-muted-foreground">Your payday is not monthly, so this monthly amount is not set aside automatically in safe to spend.</p>}
        <div className="flex items-center gap-3"><Button type="button" variant="primary" className="h-12 flex-1 rounded-2xl text-base" onClick={create}>Create jar</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
      </div>
    </Card>
  );
}

export function GoalJars() {
  const { money, currency } = useMoney();
  const [v, setV] = useState({ name: "", target: "", setAside: "" });
  const [msg, setMsg] = useState("");
  function add(e: React.FormEvent) {
    e.preventDefault();
    const target = v.target.replace(",", "."), aside = v.setAside.replace(",", ".");
    if (!v.name.trim()) return setMsg("Name the jar.");
    if (!AMT.test(target) || Number(target) <= 0) return setMsg("Enter a target such as 500 or 500.00.");
    if (aside && !AMT.test(aside)) return setMsg("Set-aside must be an amount such as 50.");
    moneyActions.addGoal({ name: v.name.trim(), target: Number(target).toFixed(2), currency, ...(aside && Number(aside) > 0 ? { setAside: Number(aside).toFixed(2) } : {}) });
    setV({ name: "", target: "", setAside: "" }); setMsg("Jar added.");
  }
  return (
    <div className="space-y-4">
      <GoalPlanner />
      <Card className="rounded-3xl">
        <SectionHeader title="Saved money to sweep" description="Cancelled plans, lower bills and refunds you won. One tap moves them into a jar. This tracks the savings; you still move the real money yourself." />
        <div className="px-4 sm:px-6"><SweepList /></div>
      </Card>
      <Card className="rounded-3xl">
        <SectionHeader title="Goal jars" />
        {money.goals.length === 0 && <p className="px-4 py-5 text-sm text-muted-foreground sm:px-6">No jars yet. Create one above.</p>}
        <ul className="grid grid-cols-2 gap-3 p-4 sm:px-6 lg:grid-cols-3">
          {money.goals.map((g, i) => { const p = goalProgress(g), color = JAR_COLORS[i % JAR_COLORS.length]; return (
            <li key={g.id} data-testid="goal" className="relative min-h-44 overflow-hidden rounded-3xl p-4" style={{ background: tint(color, 10) }}>
              <Wave pct={p.pct} color={color} />
              <div className="relative z-10 flex h-full flex-col">
                <div className="flex items-start justify-between"><span className="grid size-9 place-items-center rounded-full text-white" style={{ background: color }} aria-hidden><PiggyBank className="size-[18px]" /></span><span className="num text-xs font-medium text-muted-foreground">{p.done ? "Done" : `${p.pct}%`}</span></div>
                <p className="mt-3 text-sm font-medium">{g.name}</p>
                <p className="num font-heading text-2xl font-semibold tracking-tight">{m(g.saved, g.currency)}</p>
                <div className="sr-only" role="progressbar" aria-valuenow={p.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${g.name} progress`} />
                <p className="num text-xs text-muted-foreground">of {m(g.target, g.currency)} · {p.done ? "goal reached" : `${m(p.remaining, g.currency)} to go`}</p>
                {g.setAside && <p className="num mt-0.5 text-xs text-muted-foreground">{m(g.setAside, g.currency)} set aside each pay period</p>}
                <button type="button" aria-label={`Remove ${g.name}`} className="mt-auto inline-flex min-h-9 w-fit cursor-pointer items-center gap-1 pt-2 text-xs text-muted-foreground hover:text-destructive" onClick={() => moneyActions.removeGoal(g.id)}><Trash2 className="size-3.5" aria-hidden />Remove</button>
              </div>
            </li>); })}
        </ul>
        <form onSubmit={add} noValidate className="grid gap-4 border-t border-border/50 p-4 sm:grid-cols-3 sm:p-6">
          <Field label="Jar name" htmlFor="gj-name"><input id="gj-name" className={fieldClass} maxLength={60} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label={`Target (${currency})`} htmlFor="gj-target"><input id="gj-target" inputMode="decimal" className={fieldClass} value={v.target} onChange={(e) => setV({ ...v, target: e.target.value })} /></Field>
          <Field label="Set aside each payday (optional)" htmlFor="gj-aside" hint="Counted against safe to spend."><input id="gj-aside" inputMode="decimal" className={fieldClass} value={v.setAside} onChange={(e) => setV({ ...v, setAside: e.target.value })} /></Field>
          <div className="flex items-center gap-3 sm:col-span-3"><Button type="submit" variant="primary"><Plus className="size-4" aria-hidden />Add jar</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
        </form>
      </Card>
    </div>
  );
}
