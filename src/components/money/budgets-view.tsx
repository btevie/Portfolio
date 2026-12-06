"use client";
import { useMemo, useState } from "react";
import { AlertTriangle, Plus, Scissors, TrendingDown, TrendingUp, X } from "lucide-react";
import { Button, Card, Field, fieldClass, Pill, SectionHeader } from "@/components/ui";
import { D, formatMoney } from "@/lib/audit/money";
import { allocate, BUDGET_CATEGORIES, budgetLines, householdParts, insights, isCategory, monthOf, rollup, validateSplit, type BudgetCategory, type SpendEntry, type SplitPart } from "@/lib/money/engine";
import { moneyActions } from "@/lib/money/store";
import type { Currency } from "@/lib/types";
import { cn } from "@/lib/cn";
import { useMoney } from "./use-money";
import { CAT, CategoryIcon, Donut, MiniRing, tint, Wave } from "./visuals";

const m = (v: string, c: string) => formatMoney(v, c as Currency);
const AMT = /^\d{1,9}(\.\d{1,2})?$/;

function SplitEditor({ e, onClose }: { e: SpendEntry; onClose: () => void }) {
  const { state, money } = useMoney();
  const existing = money.splits[e.refId];
  const [parts, setParts] = useState<{ category: BudgetCategory; amount: string; person: string }[]>(existing?.map((p) => ({ ...p, person: p.person ?? "" })) ?? [{ category: e.category, amount: "", person: "" }, { category: "Other", amount: "", person: "" }]);
  const [err, setErr] = useState("");
  const total = e.total, cur = state.settings.currency as string;
  const set = (i: number, patch: Partial<(typeof parts)[number]>) => setParts(parts.map((p, n) => (n === i ? { ...p, ...patch } : p)));
  const sum = parts.reduce((s, p) => s.plus(AMT.test(p.amount.replace(",", ".")) ? D(p.amount.replace(",", ".")) : D(0)), D(0));
  const clean = (): SplitPart[] => parts.map((p) => ({ category: p.category, amount: D(p.amount.replace(",", ".")).toFixed(2), ...(p.person.trim() ? { person: p.person.trim() } : {}) }));
  function even() { const a = allocate(total, parts.map(() => 1)); setParts(parts.map((p, i) => ({ ...p, amount: a[i] ?? p.amount }))); }
  function household() { const names = ["me", ...parts.slice(1).map((p, i) => p.person.trim() || `Person ${i + 2}`)]; setParts(householdParts(total, names, e.category).map((p) => ({ ...p, person: p.person === "me" ? "" : p.person ?? "" }))); }
  function save() { const bad = validateSplit(total, clean()) ?? moneyActions.setSplit(e.refId, total, clean()); if (bad) return setErr(bad); onClose(); }
  return (
    <div className="space-y-3 rounded-xl bg-muted/60 p-4" role="group" aria-label={`Split ${e.label}`}>
      <p className="text-sm">Split <strong className="num">{m(total, cur)}</strong> across categories or people. Parts for someone else are left out of your budgets.</p>
      {parts.map((p, i) => (
        <div key={i} className="grid grid-cols-[1fr_6rem] gap-2 sm:grid-cols-[1fr_7rem_1fr_auto]">
          <select aria-label={`Part ${i + 1} category`} className={fieldClass} value={p.category} onChange={(ev) => isCategory(ev.target.value) && set(i, { category: ev.target.value })}>{BUDGET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          <input aria-label={`Part ${i + 1} amount`} inputMode="decimal" className={fieldClass} placeholder="0.00" value={p.amount} onChange={(ev) => set(i, { amount: ev.target.value })} />
          <input aria-label={`Part ${i + 1} person (blank is you)`} className={fieldClass} placeholder="Whose share? (blank = you)" maxLength={40} value={p.person} onChange={(ev) => set(i, { person: ev.target.value })} />
          <button type="button" aria-label={`Remove part ${i + 1}`} disabled={parts.length <= 2} className="grid size-11 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-40" onClick={() => setParts(parts.filter((_, n) => n !== i))}><X className="size-4" aria-hidden /></button>
        </div>
      ))}
      <p className={cn("num text-xs", sum.eq(D(total)) ? "text-ok" : "text-muted-foreground")} role="status">Parts: {m(sum.toFixed(2), cur)} of {m(total, cur)}</p>
      {err && <p role="alert" className="text-sm text-bad">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => setParts([...parts, { category: "Other", amount: "", person: "" }])} disabled={parts.length >= 8}><Plus className="size-4" aria-hidden />Add part</Button>
        <Button type="button" onClick={even}>Split evenly</Button><Button type="button" onClick={household}>Share with household</Button>
        <Button type="button" variant="primary" onClick={save}>Save split</Button>
        {existing && <Button type="button" onClick={() => { moneyActions.setSplit(e.refId, total, null); onClose(); }}>Remove split</Button>}
        <Button type="button" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

export function BudgetsView() {
  const { entries, money, day, currency } = useMoney();
  const month = monthOf(day);
  const r = useMemo(() => rollup(entries, month), [entries, month]);
  const lines = useMemo(() => budgetLines(money.budgets, r), [money.budgets, r]);
  const ins = useMemo(() => insights(entries, day), [entries, day]);
  const alerts = lines.filter((l) => l.status !== "ok");
  const monthLabel = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const totalLimit = lines.reduce((a, l) => a.plus(D(l.limit)), D(0));
  const budgetedSpent = lines.reduce((a, l) => a.plus(D(l.spent)), D(0));
  const totalSpent = BUDGET_CATEGORIES.reduce((a, c) => a.plus(r[c]), D(0));
  const leftToSpend = totalLimit.minus(budgetedSpent);
  const donut = BUDGET_CATEGORIES.map((c) => ({ key: c, value: r[c].toNumber(), color: CAT[c].color }));
  const sumSpent = ins.reduce((a, i) => a + Number(i.spent), 0), sumAvg = ins.reduce((a, i) => a + Number(i.avg), 0);
  const summary = sumAvg > 0 ? { pct: Math.round(((sumSpent - sumAvg) / sumAvg) * 100) } : null;
  const [open, setOpen] = useState<string | null>(null);
  const [lim, setLim] = useState<{ category: BudgetCategory; value: string }>({ category: "Dining", value: "" });
  const [spend, setSpend] = useState({ merchant: "", amount: "", date: day, category: "" });
  const [rule, setRule] = useState({ match: "", category: "Dining" as BudgetCategory });
  const [msg, setMsg] = useState("");
  const recent = entries.filter((e) => monthOf(e.date) === month);
  function setBudget(ev: React.FormEvent) {
    ev.preventDefault(); const v = lim.value.replace(",", ".");
    if (!AMT.test(v) || Number(v) <= 0) return setMsg("Enter a monthly limit such as 250.");
    moneyActions.setBudget(lim.category, Number(v).toFixed(2)); setLim({ ...lim, value: "" }); setMsg(`${lim.category} budget set.`);
  }
  function addSpend(ev: React.FormEvent) {
    ev.preventDefault(); const v = spend.amount.replace(",", ".");
    if (!spend.merchant.trim()) return setMsg("Enter where you spent it.");
    if (!AMT.test(v) || Number(v) <= 0) return setMsg("Enter the amount, such as 12.50.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spend.date)) return setMsg("Enter the date.");
    moneyActions.addManual({ merchant: spend.merchant.trim(), amount: Number(v).toFixed(2), date: spend.date, currency, ...(isCategory(spend.category) ? { category: spend.category } : {}) });
    setSpend({ ...spend, merchant: "", amount: "" }); setMsg("Added.");
  }
  return (
    <div className="space-y-4">
      {alerts.length > 0 && (
        <div role="alert" className="space-y-1 rounded-xl bg-warn-bg p-3 text-sm ring-1 ring-warn-line" data-testid="budget-alerts">
          {alerts.map((a) => <p key={a.category} className="flex items-center gap-2"><AlertTriangle className="size-4 shrink-0 text-warn" aria-hidden />{a.status === "over" ? <><strong>{a.category}</strong> is over budget by {m(D(a.left).abs().toFixed(2), currency)}.</> : <><strong>{a.category}</strong> is at {a.pct}% of its budget, {m(a.left, currency)} left.</>}</p>)}
        </div>
      )}
      <Card className="overflow-hidden rounded-3xl">
        <div className="flex items-center justify-between gap-3 px-5 pt-5 sm:px-6">
          <div><p className="text-sm text-muted-foreground">{monthLabel}</p><h2 className="font-heading text-lg font-semibold">Monthly budget</h2></div>
          <span className="num rounded-full bg-muted px-3 py-1 text-xs font-medium">{m(totalLimit.toFixed(2), currency)} planned</span>
        </div>
        <div className="flex flex-col items-center gap-5 px-5 py-5 sm:flex-row sm:justify-around sm:px-6">
          <Donut segs={donut} size={200} stroke={24}>
            <div><p className="text-xs text-muted-foreground">Total expenses</p><p className="num font-heading text-2xl font-semibold" data-testid="budget-total-spent">{m(totalSpent.toFixed(2), currency)}</p></div>
          </Donut>
          <div className="w-full max-w-xs space-y-3">
            <p className={cn("flex items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm", leftToSpend.lt(0) ? "bg-bad-bg text-bad" : "bg-ok-bg text-ok")} data-testid="budget-left"><span>{leftToSpend.lt(0) ? "Over budget by" : "Left to spend"}</span><strong className="num">{m(leftToSpend.abs().toFixed(2), currency)}</strong></p>
            {summary && <p className="flex items-center gap-2 rounded-2xl bg-muted/60 px-4 py-3 text-sm">{summary.pct > 0 ? <TrendingUp className="size-4 text-warn" aria-hidden /> : <TrendingDown className="size-4 text-ok" aria-hidden />}<span><strong className="num">{summary.pct > 0 ? "+" : ""}{summary.pct}%</strong> vs your 3-month average</span></p>}
          </div>
        </div>
        {lines.length > 0 && <div className="flex flex-wrap justify-center gap-x-3 gap-y-4 border-t border-border/50 px-4 py-4">{lines.map((l) => <MiniRing key={l.category} pct={l.pct} color={CAT[l.category].color} label={l.category} />)}</div>}
      </Card>

      <section aria-label={`Budgets for ${month}`}>
        <div className="mb-2 flex items-baseline justify-between px-1"><h2 className="font-heading text-base font-semibold">Envelopes</h2><span className="text-xs text-muted-foreground">{lines.length} of {BUDGET_CATEGORIES.length}</span></div>
        {lines.length === 0 && <p className="rounded-2xl bg-muted/50 p-4 text-sm text-muted-foreground">No budgets yet. Set a monthly limit for a category below.</p>}
        <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {lines.map((l) => {
            const { color } = CAT[l.category], leftPct = Math.max(0, 100 - l.pct), over = l.status === "over", low = !over && leftPct <= 25;
            return (
              <li key={l.category} data-testid="budget-line" className="relative min-h-40 overflow-hidden rounded-3xl p-4" style={{ background: tint(color, 10) }}>
                <Wave pct={over ? 0 : leftPct} color={color} />
                <div className="relative z-10 flex h-full flex-col">
                  <div className="flex items-start justify-between"><CategoryIcon category={l.category} /><span className={cn("num rounded-full px-2.5 py-0.5 text-xs font-medium", over ? "bg-bad-bg text-bad" : low ? "bg-warn-bg text-warn" : "text-muted-foreground")}>{over ? "Over" : low ? "Low" : `${leftPct}%`}</span></div>
                  <p className="mt-3 text-sm font-medium">{l.category}</p>
                  <p className={cn("num font-heading text-2xl font-semibold tracking-tight", over && "text-bad")}>{over ? `−${m(D(l.left).abs().toFixed(2), currency)}` : m(l.left, currency)}</p>
                  <p className="num text-xs text-muted-foreground">{over ? "over" : "left"} of {m(l.limit, currency)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <Card className="rounded-3xl">
        <SectionHeader title="Category allocation" description="Define your monthly spending limits and allocate amounts by category. Change an amount and click away to save it." />
        <div className="grid grid-cols-2 gap-3 px-4 pb-1 sm:px-6 lg:grid-cols-3">
          {lines.map((l) => {
            const { color } = CAT[l.category];
            return (
              <div key={l.category} className="relative rounded-2xl border border-border bg-card p-3 text-center" style={{ background: tint(color, 6) }}>
                <button type="button" aria-label={`Remove ${l.category} budget`} className="absolute right-2 top-2 grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted" onClick={() => moneyActions.setBudget(l.category, null)}><X className="size-4" aria-hidden /></button>
                <div className="mx-auto w-fit"><CategoryIcon category={l.category} size={34} /></div>
                <p className="mt-1.5 text-sm">{l.category}</p>
                <input key={l.limit} aria-label={`${l.category} limit`} inputMode="decimal" defaultValue={l.limit} className="num mx-auto mt-1 block w-24 border-0 border-b border-dashed border-foreground/40 bg-transparent text-center text-base font-semibold outline-none focus:border-primary"
                  onBlur={(e) => { const v = e.target.value.replace(",", "."); if (AMT.test(v) && Number(v) > 0) moneyActions.setBudget(l.category, Number(v).toFixed(2)); else e.target.value = l.limit; }} />
              </div>
            );
          })}
        </div>
        <form onSubmit={setBudget} noValidate className="grid gap-4 border-t border-border/50 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end sm:p-6">
          <Field label="Category" htmlFor="bg-cat"><select id="bg-cat" className={fieldClass} value={lim.category} onChange={(e) => isCategory(e.target.value) && setLim({ ...lim, category: e.target.value })}>{BUDGET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label={`Monthly limit (${currency})`} htmlFor="bg-lim"><input id="bg-lim" inputMode="decimal" className={fieldClass} value={lim.value} onChange={(e) => setLim({ ...lim, value: e.target.value })} /></Field>
          <Button type="submit" variant="primary" className="h-11 rounded-2xl"><Plus className="size-4" aria-hidden />Set budget</Button>
          <span role="status" className="text-sm text-muted-foreground sm:col-span-3">{msg}</span>
        </form>
      </Card>

      <Card className="rounded-3xl">
        <SectionHeader title="This month against your 3-month average" />
        <ul className="divide-y divide-line px-4 sm:px-6">
          {ins.length === 0 && <li className="py-4 text-sm text-muted-foreground">Nothing to compare yet.</li>}
          {ins.map((i) => (
            <li key={i.category} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm" data-testid="insight">
              <span className="font-medium">{i.category}</span>
              <span className="num flex items-center gap-2">{m(i.spent, currency)} <span className="text-xs text-muted-foreground">avg {m(i.avg, currency)}</span>
                {i.deltaPct === null ? <Pill>{i.trend === "new" ? "New" : "–"}</Pill> : <Pill tone={i.trend === "up" ? "warn" : i.trend === "down" ? "ok" : "neutral"}>{i.trend === "up" ? <TrendingUp className="mr-1 size-3" aria-hidden /> : i.trend === "down" ? <TrendingDown className="mr-1 size-3" aria-hidden /> : null}{i.deltaPct > 0 ? "+" : ""}{i.deltaPct}%</Pill>}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="rounded-3xl">
        <SectionHeader title="Spending this month" description="Tap Split to share one bill across categories or with your household. Your budgets count only your own share." />
        <ul className="divide-y divide-line px-4 sm:px-6">
          {recent.length === 0 && <li className="py-4 text-sm text-muted-foreground">Nothing this month yet. Add spending below or save a bill.</li>}
          {recent.map((e) => (
            <li key={e.id} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="min-w-0 truncate"><strong>{e.label}</strong> <span className="text-xs text-muted-foreground">{e.date} · {e.category}{e.split ? (e.mine ? " · split" : " · someone else's share") : ""}</span></span>
                <span className="num flex items-center gap-2">{m(e.amount, currency)}
                  {!e.id.includes("#") || e.id.endsWith("#0") ? <button type="button" className="inline-flex min-h-9 cursor-pointer items-center gap-1 text-xs font-medium text-primary" onClick={() => setOpen(open === e.refId ? null : e.refId)}><Scissors className="size-3.5" aria-hidden />Split</button> : null}</span></div>
              {open === e.refId && <div className="mt-2"><SplitEditor e={e} onClose={() => setOpen(null)} /></div>}
            </li>
          ))}
        </ul>
        <form onSubmit={addSpend} noValidate className="grid gap-4 border-t border-border/50 p-4 sm:grid-cols-4 sm:p-6">
          <Field label="Where" htmlFor="sp-m"><input id="sp-m" className={fieldClass} maxLength={80} value={spend.merchant} onChange={(e) => setSpend({ ...spend, merchant: e.target.value })} /></Field>
          <Field label={`Amount (${currency})`} htmlFor="sp-a"><input id="sp-a" inputMode="decimal" className={fieldClass} value={spend.amount} onChange={(e) => setSpend({ ...spend, amount: e.target.value })} /></Field>
          <Field label="Date" htmlFor="sp-d"><input id="sp-d" type="date" className={fieldClass} value={spend.date} onChange={(e) => setSpend({ ...spend, date: e.target.value })} /></Field>
          <Field label="Category" htmlFor="sp-c"><select id="sp-c" className={fieldClass} value={spend.category} onChange={(e) => setSpend({ ...spend, category: e.target.value })}><option value="">Guess it</option>{BUDGET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <div className="sm:col-span-4"><Button type="submit" variant="primary"><Plus className="size-4" aria-hidden />Add spending</Button></div>
        </form>
        {money.manual.length > 0 && <ul className="border-t border-border/50 px-4 py-2 text-xs text-muted-foreground sm:px-6">{money.manual.slice(-5).map((x) => <li key={x.id} className="flex items-center justify-between py-1"><span>{x.date} · {x.merchant} · {m(x.amount, x.currency)}</span><button type="button" className="min-h-9 cursor-pointer hover:text-destructive" onClick={() => moneyActions.removeManual(x.id)}>Remove</button></li>)}</ul>}
      </Card>

      <Card className="rounded-3xl">
        <SectionHeader title="Custom rules" description="Any merchant whose name contains the text goes to the category you pick. The first matching rule wins." />
        <ul className="divide-y divide-line px-4 sm:px-6">{money.rules.map((x) => <li key={x.id} className="flex items-center justify-between py-2 text-sm"><span>“{x.match}” → <strong>{x.category}</strong></span><button type="button" className="min-h-9 cursor-pointer text-xs hover:text-destructive" onClick={() => moneyActions.removeRule(x.id)}>Remove</button></li>)}</ul>
        <form onSubmit={(ev) => { ev.preventDefault(); if (!rule.match.trim()) return; moneyActions.addRule({ match: rule.match.trim(), category: rule.category }); setRule({ ...rule, match: "" }); }} className="flex flex-wrap items-end gap-3 p-4 sm:p-6">
          <Field label="Name contains" htmlFor="ru-m"><input id="ru-m" className={fieldClass} maxLength={60} value={rule.match} onChange={(e) => setRule({ ...rule, match: e.target.value })} /></Field>
          <Field label="Category" htmlFor="ru-c"><select id="ru-c" className={fieldClass} value={rule.category} onChange={(e) => isCategory(e.target.value) && setRule({ ...rule, category: e.target.value })}>{BUDGET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Button type="submit">Add rule</Button>
        </form>
      </Card>
    </div>
  );
}
