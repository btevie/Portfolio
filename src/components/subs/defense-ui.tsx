"use client";
import { useState } from "react";
import { Layers, Repeat, ShieldAlert, TrendingUp } from "lucide-react";
import { PlaybookView } from "@/components/parity/playbook-view";
import { CopyButton } from "@/components/parity/playbook-view";
import { Card, Modal, Pill, SectionHeader } from "@/components/ui";
import { Fold } from "./fold";
import { formatMoney } from "@/lib/audit/money";
import { cn } from "@/lib/cn";
import { fmtDate } from "@/lib/format";
import { airlocks, annualArbitrage, costPerUse, hikeHistory, isLowValue, ladderContext, LOW_VALUE_PER_USE, overlapGroups, revocationKit, TIERS, USAGE_LABEL, usageText, type Tier, type Usage } from "@/lib/subs/defense";
import type { Sub } from "@/lib/subs/engine";
import { subActions } from "@/lib/subs/store";

const money = (n: number, c: string) => formatMoney(n, c as never);
const chip = "inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3 text-xs font-medium pointer-coarse:min-h-11";

/** Plans that charge within 72 hours, with the notice window and a one-click stop kit. */
export function AirlockPanel({ subs, asOf, sender }: { subs: Sub[]; asOf: string; sender: string }) {
  const [kit, setKit] = useState<Sub | null>(null);
  const rows = airlocks(subs, asOf);
  if (!rows.length) return null;
  const k = kit ? revocationKit(kit, sender, asOf) : null;
  return (
    <Card className="mb-4">
      <SectionHeader title="Renewal Airlock" description="Charging within 72 hours. Stop it now, before it settles." />
      <ul className="divide-y divide-line text-sm">{rows.map(({ sub, lock }) => (
        <li key={sub.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
          <ShieldAlert className="size-4 shrink-0 text-bad" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2"><strong>{sub.name}</strong><span className="num">{money(sub.amount, sub.currency)}</span><Pill tone="bad">{lock.hoursLeft === 0 ? "Charges today" : `Within ${lock.hoursLeft} hours`}</Pill>{lock.rail && <span className="hidden sm:inline-flex"><Pill>{lock.rail}</Pill></span>}</p>
            <p className="line-clamp-2 text-muted-foreground sm:line-clamp-none">{lock.window}</p>
          </div>
          <button type="button" onClick={() => setKit(sub)} className={cn(chip, "border-line hover:bg-muted")}>{lock.rail === "SEPA / Direct Debit" ? "SEPA revocation kit" : "Stop renewal"}</button>
        </li>))}
      </ul>
      <Modal open={!!kit && !!k} onClose={() => setKit(null)} title={k ? `${k.title}: ${kit!.name}` : ""} wide>
        {k && kit && <div className="space-y-4 text-sm">
          <ol className="list-decimal space-y-2 pl-5">{k.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <p className="text-muted-foreground">If it is charged anyway: {k.chargeback} Disputes are usually open for about {k.windowDays} days, but the provider&apos;s own terms decide.</p>
          <textarea readOnly aria-label="Notice to copy" className="h-44 w-full rounded-xl border border-input bg-card p-3 text-sm" value={k.letter} />
          <CopyButton text={k.letter} label="Copy notice" />
          <p className="text-xs text-muted-foreground">Overbill sends nothing. Charge date {fmtDate(kit.nextDate)}. This is general information, not legal advice.</p>
        </div>}
      </Modal>
    </Card>
  );
}

/** One-click usage tag and the cost per use it gives. */
export function UsageControl({ s }: { s: Sub }) {
  const set = (u: Usage) => subActions.setUsage(s.key, s.usage === u ? null : u);
  const c = costPerUse(s);
  return (
    <div className="space-y-1.5">
      <div role="group" aria-label={`How often you use ${s.name}`} className="flex flex-wrap gap-2">
        {(Object.keys(USAGE_LABEL) as Usage[]).map((u) => <button key={u} type="button" aria-pressed={s.usage === u} onClick={() => set(u)} className={cn(chip, s.usage === u ? "border-transparent bg-selected text-background" : "border-line text-muted-foreground hover:bg-muted")}>{USAGE_LABEL[u]}</button>)}
      </div>
      <p className="text-sm text-muted-foreground">{c ? usageText(s, (n) => money(n, s.currency)) : "Tag how often you use it to see what each use costs."}{isLowValue(s) && c?.perUse !== null ? ` Over ${money(LOW_VALUE_PER_USE, s.currency)} a use counts as low value.` : ""}</p>
    </div>
  );
}

export function RepeatBadge({ s, asOf }: { s: Sub; asOf: string }) {
  const h = hikeHistory(s, asOf);
  if (!h || !h.offender) return null;
  return <Pill tone="bad" title={`${h.count12m} price rises in 12 months, ${h.cumulativePct}% in total (${money(h.from, s.currency)} to ${money(h.to, s.currency)})`}><Repeat className="mr-1 size-3" aria-hidden />{h.count12m} rises, +{h.cumulativePct}% in 12 mo</Pill>;
}

/** Three rungs of push-back, each with its own letter built from the exact figures. */
export function Ladder({ s, sender, asOf }: { s: Sub; sender: string; asOf: string }) {
  const [tier, setTier] = useState<Tier>(1);
  const h = hikeHistory(s, asOf);
  const ctx = ladderContext(tier, s, sender, asOf);
  if (!ctx) return null;
  return (
    <div className="space-y-3">
      {h && h.count12m > 0 && <p className="text-sm"><strong>{h.count12m} price rise{h.count12m === 1 ? "" : "s"} in 12 months</strong>, {money(h.from, s.currency)} to {money(h.to, s.currency)} ({h.cumulativePct > 0 ? "+" : ""}{h.cumulativePct}%).{h.offender && " Repeat offender: say so in your letter."}</p>}
      <div role="radiogroup" aria-label="How hard to push back" className="flex flex-col gap-2 sm:flex-row">
        {TIERS.map((t) => (
          <button key={t.tier} type="button" role="radio" aria-checked={tier === t.tier} onClick={() => setTier(t.tier)} className={cn("flex-1 cursor-pointer rounded-xl border p-3 text-left text-sm", tier === t.tier ? "border-transparent bg-selected text-background" : "border-line hover:bg-muted")}>
            <span className="block font-semibold">{t.label}</span><span className={cn("block text-xs", tier === t.tier ? "opacity-80" : "text-muted-foreground")}>{t.hint}</span>
          </button>))}
      </div>
      <PlaybookView key={tier} context={ctx} />
    </div>
  );
}

/** Annual-billing savings and overlapping plans. Estimates and possibilities, both labelled as such. */
export function InsightsCards({ subs, asOf }: { subs: Sub[]; asOf: string }) {
  const arb = annualArbitrage(subs, asOf);
  const over = overlapGroups(subs);
  if (!arb.length && !over.length) return null;
  return (
    <>
      {arb.length > 0 && <Fold title="Annual billing could cost less" hint={arb.every((x) => x.sub.currency === arb[0].sub.currency) ? <span className="num font-semibold text-foreground">~{money(arb.reduce((a, x) => a + x.saveYearly, 0), arb[0].sub.currency)} / year</span> : <span>{arb.length} plans</span>}>
        <p className="px-5 pt-3 text-sm text-muted-foreground">Monthly plans with 4 or more bills. Estimate assumes about two months free on an annual plan: check the vendor&apos;s real annual price.</p>
        <ul className="divide-y divide-line text-sm">{arb.map((a) => (
          <li key={a.sub.key} className="flex items-start justify-between gap-4 px-5 py-3">
            <span><strong>{a.sub.name}</strong> {a.caution && <Pill tone="warn"><TrendingUp className="mr-1 size-3" aria-hidden />Recent price rise</Pill>}<span className="block text-muted-foreground">{a.reason}</span></span>
            <span className="num shrink-0 font-semibold">~{money(a.saveYearly, a.sub.currency)} / year</span>
          </li>))}</ul>
      </Fold>}
      {over.length > 0 && <Fold title="Possible overlaps" hint={<span>{over.length} group{over.length === 1 ? "" : "s"}</span>}>
        <p className="px-5 pt-3 text-sm text-muted-foreground">Plans that seem to do the same job. Not confirmed: you may need both.</p>
        <ul className="divide-y divide-line text-sm">{over.map((o) => (
          <li key={`${o.group}${o.currency}`} className="px-5 py-3">
            <p className="flex flex-wrap items-center justify-between gap-2"><span className="flex items-center gap-2"><Layers className="size-4 text-muted-foreground" aria-hidden /><strong>{o.group}</strong><span className="text-muted-foreground">{o.subs.length} plans</span></span><span className="num font-semibold">{money(o.combinedYearly, o.currency)} / year combined</span></p>
            <p className="mt-1 text-muted-foreground">{o.subs.map((s) => `${s.name} ${money(s.yearly, s.currency)}`).join(", ")}</p>
          </li>))}</ul>
      </Fold>}
    </>
  );
}
