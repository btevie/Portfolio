"use client";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { CalendarDays, Ghost, Heart, Landmark, Plus, Repeat, Sparkles, Trash2 } from "lucide-react";
import { CuteBank, CuteJar, CutePurse } from "@/components/ui/cute-icons";
import { PriceHike } from "@/components/ui/domain-icons";
import { OutlookView } from "@/components/outlook-view";
import { SlideView } from "@/components/ui/slide-view";
import { Button, Card, Disclosure, Field, fieldClass, PageHeader, Pill, PillTabs, SectionHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { CURRENCIES, currencyName } from "@/lib/currencies";
import { fmtDate } from "@/lib/format";
import { ACCOUNT_KINDS, groupRecurring, isLiability, netWorth, netWorthByCurrency, type AccountKind, type PayCadence } from "@/lib/money/engine";
import { moneyActions } from "@/lib/money/store";
import { CADENCE_LABEL, type Sub } from "@/lib/subs/engine";
import type { Currency } from "@/lib/types";
import { BudgetsView } from "./budgets-view";
import { CancelAssistant, ZombieAlert } from "./cancel-assistant";
import { GoalJars } from "./goal-jars";
import { NegotiateWizard } from "./negotiate-wizard";
import { SafeToSpendCard } from "./safe-card";
import { useMoney } from "./use-money";
import { Avatar, BigMoney } from "./visuals";
import { SelectMenu } from "@/components/ui/select-menu";

const KIND_COLOR: Record<AccountKind, string> = { checking: "#4fb58c", savings: "#5b9df8", credit: "#f0795e", loan: "#e2559b", asset: "#e8a94a" };

type Tab = "today" | "accounts" | "budgets" | "recurring" | "lower" | "goals" | "outlook";
const TABS = ["today", "accounts", "budgets", "recurring", "lower", "goals", "outlook"] as const;
const m = (v: string | number, c: string) => formatMoney(String(v), c as Currency);
const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: `${currencyName(c)} (${c})` }));
const AMT = /^\d{1,12}(\.\d{1,2})?$/;

function Accounts() {
  const { money, currency, safe } = useMoney();
  const nw = netWorth(money.accounts, currency);
  const otherWorth = netWorthByCurrency(money.accounts).filter((x) => x.currency !== currency);
  const [v, setV] = useState({ name: "", kind: "checking" as AccountKind, balance: "", currency });
  const [pd, setPd] = useState({ next: money.payday?.next ?? "", cadence: (money.payday?.cadence ?? "monthly") as PayCadence });
  const [msg, setMsg] = useState("");
  const [panel, setPanel] = useState<"add" | "payday" | null>(money.accounts.length === 0 ? "add" : null); // forms stay folded away until asked for
  function add(e: React.FormEvent) {
    e.preventDefault(); const b = v.balance.replace(",", ".");
    if (!v.name.trim()) return setMsg("Name the account.");
    if (!AMT.test(b)) return setMsg("Enter the balance as a plain amount. For a card or loan, enter what you owe.");
    moneyActions.addAccount({ name: v.name.trim(), kind: v.kind, balance: Number(b).toFixed(2), currency: v.currency }); setV({ ...v, name: "", balance: "" }); setMsg("Added.");
  }
  return (
    <div className="space-y-4">
      <section aria-label="Net worth" className="rounded-3xl bg-[color-mix(in_oklch,var(--primary)_12%,var(--card))] p-6 text-foreground sm:p-7">
        <p className="text-sm text-muted-foreground">Net worth</p>
        <BigMoney value={m(nw.net, currency)} className={`num mt-1 font-heading text-5xl font-semibold tracking-tight [&>span]:text-muted-foreground ${Number(nw.net) < 0 ? "text-bad" : ""}`} />
        <div className="mt-3 flex flex-wrap gap-2 text-xs"><span className="num rounded-full bg-foreground/[0.07] px-3 py-1">Assets {m(nw.assets, currency)}</span><span className="num rounded-full bg-foreground/[0.07] px-3 py-1">Owed {m(nw.liabilities, currency)}</span></div>
        {otherWorth.length > 0 && <div className="mt-3 border-t border-border/50 pt-3">
          <p className="text-xs text-muted-foreground">Other currencies, kept separate. No exchange rates are applied.</p>
          <ul className="mt-1 space-y-1">{otherWorth.map((x) => <li key={x.currency} className="flex flex-wrap justify-between gap-x-4 text-xs"><span className="font-medium">{x.currency} · {x.accounts} account{x.accounts === 1 ? "" : "s"}</span><span className="num">Net {m(x.net, x.currency)} <span className="text-muted-foreground">(assets {m(x.assets, x.currency)} · owed {m(x.liabilities, x.currency)})</span></span></li>)}</ul>
        </div>}
        <div className="mt-5 flex gap-5 text-xs">
          {([["add", Plus, "Add"], ["payday", CalendarDays, "Payday"]] as const).map(([key, Icon, label]) => (
            <button type="button" key={key} onClick={() => { setPanel(key); setTimeout(() => document.getElementById(key === "add" ? "add-account" : "payday")?.scrollIntoView({ block: "center", behavior: "smooth" }), 80); }} className="flex w-16 cursor-pointer flex-col items-center gap-1.5 text-foreground/80"><span className="grid size-12 place-items-center rounded-full bg-foreground/[0.07]"><Icon className="size-5" aria-hidden /></span>{label}</button>
          ))}
        </div>
      </section>
      <Card className="rounded-3xl">
        <SectionHeader icon={CuteBank} title="Accounts" description="Typed in by you and kept in this browser. Only checking counts toward safe to spend, unless you tick it for another account." />
        <ul className="divide-y divide-line px-4 sm:px-6">
          {money.accounts.length === 0 && <li className="py-4 text-sm text-muted-foreground">No accounts yet.</li>}
          {money.accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm" data-testid="account">
              <span className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-full text-white" style={{ background: KIND_COLOR[a.kind] }} aria-hidden><Landmark className="size-[18px]" /></span><span><strong className="block">{a.name}</strong><span className="text-xs text-muted-foreground">{ACCOUNT_KINDS.find((k) => k.id === a.kind)?.label}</span></span></span>
              <span className="flex items-center gap-2">
                {!isLiability(a.kind) && a.kind !== "checking" && <label className="flex items-center gap-1 text-xs text-muted-foreground"><input type="checkbox" checked={a.spendable ?? false} onChange={(e) => moneyActions.updateAccount(a.id, { spendable: e.target.checked })} />Spendable</label>}
                <label className="sr-only" htmlFor={`bal-${a.id}`}>Balance of {a.name}</label>
                <input id={`bal-${a.id}`} inputMode="decimal" className="num h-9 w-28 rounded-lg border border-input bg-card px-2 text-right text-sm" defaultValue={a.balance} onBlur={(e) => { const b = e.target.value.replace(",", "."); if (AMT.test(b) && Number(b).toFixed(2) !== a.balance) moneyActions.setBalance(a.id, Number(b).toFixed(2)); else e.target.value = a.balance; }} />
                <span className="text-xs text-muted-foreground">{a.currency}</span>
                <button type="button" aria-label={`Remove ${a.name}`} className="grid size-9 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted" onClick={() => moneyActions.removeAccount(a.id)}><Trash2 className="size-4" aria-hidden /></button>
              </span>
            </li>
          ))}
        </ul>
        {panel === "add" ? (
        <form id="add-account" onSubmit={add} noValidate className="grid gap-4 border-t border-border/50 p-5 sm:grid-cols-2 lg:grid-cols-4 sm:p-7">
          <Field label="Name" htmlFor="ac-n"><input id="ac-n" className={fieldClass} maxLength={60} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label="Type" htmlFor="ac-k"><select id="ac-k" className={fieldClass} value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as AccountKind })}>{ACCOUNT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></Field>
          <div><label className="mb-1.5 block text-sm font-medium" htmlFor="ac-currency">Currency</label><SelectMenu id="ac-currency" label="Account currency" searchable value={v.currency} options={CURRENCY_OPTIONS} onChange={(value) => setV({ ...v, currency: value })} /></div>
          <Field label={`${isLiability(v.kind) ? "Amount owed" : "Balance"} (${v.currency})`} htmlFor="ac-b"><input id="ac-b" inputMode="decimal" className={fieldClass} value={v.balance} onChange={(e) => setV({ ...v, balance: e.target.value })} /></Field>
          <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-4"><Button type="submit" variant="primary"><Plus className="size-4" aria-hidden />Add account</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
        </form>
        ) : (
          <div className="border-t border-border/60 p-6 sm:p-8"><Button type="button" variant="primary" onClick={() => setPanel("add")}><Plus className="size-4" aria-hidden />Add an account</Button></div>
        )}
      </Card>
      <Card className="rounded-3xl" id="payday">
        <SectionHeader icon={CalendarDays} title="Payday" description="Safe to spend runs from today to your next payday. It rolls forward by itself." />
        {panel !== "payday" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 p-6 sm:p-8">
            <p className="inline-flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-sm font-medium"><CalendarDays className="size-4 text-primary" aria-hidden />Next: {fmtDate(safe.payday)}{safe.paydaySet ? "" : " (end of month)"}</p>
            <Button type="button" onClick={() => setPanel("payday")}>{money.payday ? "Change" : "Set payday"}</Button>
          </div>
        ) : (
        <div className="flex flex-wrap items-end gap-3 p-6 sm:p-8">
          <Field label="A payday date" htmlFor="pd-d"><input id="pd-d" type="date" className={fieldClass} value={pd.next} onChange={(e) => setPd({ ...pd, next: e.target.value })} /></Field>
          <Field label="How often" htmlFor="pd-c"><select id="pd-c" className={fieldClass} value={pd.cadence} onChange={(e) => setPd({ ...pd, cadence: e.target.value as PayCadence })}><option value="weekly">Weekly</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Monthly</option></select></Field>
          <Button type="button" variant="primary" disabled={!pd.next} onClick={() => moneyActions.setPayday({ next: pd.next, cadence: pd.cadence })}>Save payday</Button>
          {money.payday && <Button type="button" onClick={() => moneyActions.setPayday(null)}>Clear</Button>}
          <p className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm"><CalendarDays className="size-4 text-primary" aria-hidden />Next: {fmtDate(safe.payday)}{safe.paydaySet ? "" : " (end of month)"}</p>
        </div>
        )}
      </Card>
    </div>
  );
}

function SubList({ list, sender, empty }: { list: Sub[]; sender: string; empty: string }) {
  if (!list.length) return <p className="px-4 py-4 text-sm text-muted-foreground sm:px-6">{empty}</p>;
  return (
    <ul className="divide-y divide-line px-4 sm:px-6">{list.map((s) => (
      <li key={s.key} className="py-2" data-testid="recurring-item">
        <Disclosure title={<span className="flex flex-wrap items-center gap-2.5"><Avatar name={s.name} />{s.name}{s.mark === "cancel" && <Pill tone="primary">To cancel</Pill>}</span>} subtitle={`${m(s.amount, s.currency)} · ${CADENCE_LABEL[s.cadence].toLowerCase()} · next ${fmtDate(s.nextDate)}`}>
          <CancelAssistant sub={s} sender={sender} />
        </Disclosure>
      </li>
    ))}</ul>
  );
}

function Recurring() {
  const { subs, currency, state, zombies, money } = useMoney();
  const mine = subs.filter((s) => s.currency === currency);
  const g = groupRecurring(mine), monthly = (l: Sub[]) => l.reduce((a, s) => a + s.monthly, 0).toFixed(2);
  const cancelled = mine.filter((s) => s.mark === "cancelled");
  const byCancel = new Map<string, typeof zombies>();
  for (const z of zombies) byCancel.set(z.cancellationId, [...(byCancel.get(z.cancellationId) ?? []), z]);
  return (
    <div className="space-y-4">
      {byCancel.size > 0 && <div className="space-y-2" data-testid="zombies">{[...byCancel.values()].map((z) => <ZombieAlert key={z[0].cancellationId} z={z} sender={state.user.name} />)}</div>}
      <Card className="rounded-3xl">
        <SectionHeader title="Bills & Utilities" description="Power, water, internet, phone and other bills you owe each period. These often have contracts and notice periods." action={<span className="num text-sm font-semibold">{m(monthly(g.bills), currency)}/mo</span>} />
        <SubList list={g.bills} sender={state.user.name} empty="No recurring bills found yet. Save a few bills from the same provider and they appear here." />
      </Card>
      <Card className="rounded-3xl">
        <SectionHeader title="Subscriptions & Memberships" description="Streaming, software, gyms and apps. Usually easy to cancel." action={<span className="num text-sm font-semibold">{m(monthly(g.memberships), currency)}/mo</span>} />
        <SubList list={g.memberships} sender={state.user.name} empty="No subscriptions yet." />
        <p className="border-t border-border/50 px-5 py-4 text-sm sm:px-7"><Link href="/subscriptions" className="font-medium text-primary">Add one by hand, or see the calendar and price watch</Link></p>
      </Card>
      {cancelled.length > 0 && (
        <Card className="rounded-3xl">
          <SectionHeader title="Cancelled, still watched" description="If a cancelled provider bills you again after the notice period, it shows up above as a zombie charge." />
          <ul className="divide-y divide-line px-4 sm:px-6">{cancelled.map((s) => <li key={s.key} className="flex items-center justify-between py-2.5 text-sm"><span className="flex items-center gap-2"><Ghost className="size-4 text-muted-foreground" aria-hidden />{s.name}</span><span className="text-xs text-muted-foreground">{money.cancellations.some((c) => c.subKey === s.key) ? "Watching" : "Not watched"}</span></li>)}</ul>
        </Card>
      )}
    </div>
  );
}

export function MoneyHub() {
  // ?tab=goals opens that view; the server render and first paint use the default, so hydration always matches.
  const asked = useSyncExternalStore(() => () => undefined, () => new URLSearchParams(window.location.search).get("tab"), () => null);
  const [picked, setTab] = useState<Tab | null>(null);
  const tab: Tab = picked ?? ((TABS as readonly string[]).includes(asked ?? "") ? (asked as Tab) : "today");
  const { toSweep, zombies, safe } = useMoney();
  return (
    <>
      <PageHeader title="Money" description="What is safe to spend until payday, your budgets, and the savings you keep. Everything stays in this browser, and there is no fee on anything you save." />
      <div className="mb-4"><PillTabs id="money" label="Money views" value={tab} onChange={setTab} items={[
        { value: "today", label: "Safe to spend", icon: CutePurse }, { value: "accounts", label: "Accounts", icon: CuteBank }, { value: "budgets", label: "Budgets", icon: CuteJar },
        { value: "recurring", label: "Recurring", count: zombies.length || undefined, icon: Repeat }, { value: "lower", label: "Lower a bill", icon: PriceHike }, { value: "goals", label: "Goal jars", count: toSweep.length || undefined, icon: Heart }, { value: "outlook", label: "Outlook", icon: Sparkles }]} /></div>
      <SlideView value={tab} order={TABS}>
      {tab === "today" && (
        <div className="space-y-4">
          <SafeToSpendCard onSetup={() => { setTab("accounts"); setTimeout(() => { document.getElementById("add-account")?.scrollIntoView({ block: "center" }); document.getElementById("ac-n")?.focus({ preventScroll: true }); }, 120); }} />
          {safe.spendableAccounts > 0 && (
            <Card className="rounded-3xl">
              <SectionHeader title="What is counted" />
              <ul className="divide-y divide-line px-4 text-sm sm:px-6">
                {[...safe.bills.map((b) => ({ ...b, kind: "Bill" })), ...safe.subs.map((s) => ({ ...s, kind: "Renewal" }))].sort((a, b) => a.date.localeCompare(b.date)).map((o) => <li key={o.id} className="flex items-center justify-between gap-3 py-3"><span className="flex items-center gap-3"><Avatar name={o.label} /><span><strong className="block font-medium">{o.label}</strong><span className="text-xs text-muted-foreground">{o.kind} · {fmtDate(o.date)}</span></span></span><span className="num font-semibold">−{m(o.amount, safe.currency)}</span></li>)}
                {safe.bills.length + safe.subs.length === 0 && <li className="py-3 text-muted-foreground">No bills or renewals fall before payday.</li>}
              </ul>
            </Card>
          )}
        </div>
      )}
      {tab === "accounts" && <Accounts />}
      {tab === "budgets" && <BudgetsView />}
      {tab === "recurring" && <Recurring />}
      {tab === "lower" && <NegotiateWizard />}
      {tab === "goals" && <GoalJars />}
      {tab === "outlook" && <OutlookView />}
      </SlideView>
    </>
  );
}
