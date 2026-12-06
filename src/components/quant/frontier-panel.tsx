"use client";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import type { AuditFinding, Invoice } from "@/lib/types";
import { drift, geometry, ledgerShape, stopping, topology, wealth } from "@/quant/frontier";
import { driftTake, fisherTake, hodgeTake, shapeTake, stopTake, wealthTake } from "@/lib/quant/takeaways";
import { Disclosure, fieldClass, Pill } from "@/components/ui";
import { Take } from "./take";

const LIMIT_KEY = "overbill:approval-limit";
const readLimit = () => { try { return localStorage.getItem(LIMIT_KEY) ?? ""; } catch { return ""; } };
const n = (v: number, d = 2) => v.toFixed(d);

export function Block({ title, value, take, flag, children }: { title: string; value: string; take: string; flag?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">{title}</h4>{flag && <Pill tone="warn">{flag}</Pill>}</div>
      <p className="num text-sm font-medium">{value}</p>
      <Take>{take}</Take>
      <div className="text-xs text-muted-foreground">{children}</div>
    </section>
  );
}

function Diagnostics({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const state = useAppState();
  const [limit, setLimit] = useState(readLimit);
  const [debit, setDebit] = useState("");
  const fixed = useMemo(() => ({ d: drift(inv, state.invoices), w: wealth(inv, state.invoices), g: geometry(inv, state.invoices), h: ledgerShape(inv, state) }), [inv, state]);
  const t = useMemo(() => topology(inv, state.invoices, Number(limit.replace(",", ".")) || 0), [inv, state.invoices, limit]);
  const s = stopping(inv, state, open, today(), debit);
  const { d, w, g, h } = fixed;
  const m = (v: number) => formatMoney(v.toFixed(2), inv.currency);
  return (
    <div className="divide-y divide-border" data-testid="frontier-panel">
      <p className="pb-3 text-xs text-muted-foreground">Research diagnostics on this vendor’s saved bills. They never create findings or change totals, and a flag is a reason to look, not proof of an error.</p>

      <Block title="Billing shape drift (Wasserstein W₂)" take={driftTake(d)} flag={d?.drifted ? "Shape changed" : undefined} value={d ? `W₂ ${n(d.distance, 3)} (unsmoothed ${n(d.exact, 3)}), usual up to ${n(d.limit, 3)}` : "Needs 4 earlier bills"}>
        How far the spread of line amounts has moved, on a log scale. It can move when the average and median do not.
      </Block>

      <Block title="Sequential evidence (e-value wealth)" take={wealthTake(w.crossedAt >= 0)} flag={w.crossedAt >= 0 ? "Crossed threshold" : undefined} value={`Wealth ${n(w.last.wealth)} of ${w.threshold} after ${w.steps.length} bill${w.steps.length === 1 ? "" : "s"} (this bill p = ${n(w.last.p)})`}>
        Bets that totals keep ranking unusually high. If bills came in no particular order, the chance of ever reaching {w.threshold} is at most 5% for this vendor, however often you look. Ordinary price rises count too, and a short history rarely gets there.
      </Block>

      <Block title="Dispute timing (optimal stopping)" take={stopTake(s)} value={!s ? "Nothing in dispute" : !s.solution ? "The entered deadline has passed" : `Model suggests: ${s.solution.now} (worth about ${m(s.solution.worth)} of ${m(s.model.claim)})`}>
        {s && <>
          {s.solution && <p>{Object.entries(s.solution.values).map(([a, v]) => `${a} ${m(v)}`).join(" · ")}</p>}
          <p>Horizon: {s.horizon.weeks} week{s.horizon.weeks === 1 ? "" : "s"}, {s.horizon.source}. {s.hasCase ? "" : "No case yet, so this assumes you dispute today. "}Assumed odds, not measured: vendor improves {Math.round(s.model.waitUp * 100)}% a week if you wait, {Math.round(s.model.counterUp * 100)}% if you counter ({m(s.model.counterCost)}); an outside body, from day {s.model.adrFromDay}, finds for you {Math.round(s.model.winProb * 100)}% ({m(s.model.escalateCost)}).</p>
          <label className="mt-2 block max-w-56">Direct debit date, if paid that way<input type="date" className={fieldClass} value={debit} onChange={(e) => setDebit(e.target.value)} /></label>
        </>}
      </Block>

      <Block title="Fee loops (Hodge decomposition)" take={hodgeTake(h ? h.hodge.loopShare : null)} flag={h && h.hodge.loopShare > 0.01 ? "Circular fees" : undefined} value={h ? `Loop share ${n(h.hodge.loopShare * 100, 1)}%: curl ${n(Math.sqrt(h.hodge.energy.curl))}, harmonic ${n(Math.sqrt(h.hodge.energy.harmonic))}, gradient ${n(Math.sqrt(h.hodge.energy.gradient))}${h.hodge.energy.gradient > 0 ? `; curl / gradient ${n(Math.sqrt(h.hodge.energy.curl / h.hodge.energy.gradient))}` : ""}` : `No fee lines in ${inv.currency}`}>
        All vendors in {inv.currency}. Money flows one way (gradient) unless a fee line names another vendor and closes a loop: short loops are curl, longer ones harmonic.
      </Block>

      <Block title="Fisher-Rao distance" take={fisherTake(g ? g.distance : null)} value={g ? `${n(g.distance)} for the bill total${g.taxDistance === null ? "" : `, ${n(g.taxDistance)} for the tax share`}` : "Needs 3 earlier bills"}>
        How far this one bill moves the vendor’s fitted model after one natural-gradient step. 0 means no movement; larger is more surprising.
      </Block>

      <Block title="Shape of the history (persistent homology)" take={shapeTake(!!t.shape, !!t.split)} flag={t.split ? "Possible split billing" : undefined} value={t.shape ? `${t.shape.clusters} cluster${t.shape.clusters === 1 ? "" : "s"} (H₀), ${t.shape.loops} lasting loop${t.shape.loops === 1 ? "" : "s"} (H₁, longest ${n(t.shape.longest)}), changed ${n(t.shape.change)} with this bill` : "Needs 5 bills"}>
        <p>Points are amount, days since the last bill and tax share. A loop means the billing cycles through states. It does not by itself show splitting.</p>
        {t.split && <p className="mt-1 text-foreground">{t.split.amounts.map(m).join(" + ")} = {m(t.split.total)} between {t.split.dates[0]} and {t.split.dates.at(-1)}, each under your limit.</p>}
        <label className="mt-3 block max-w-56">Approval limit to test for splitting ({inv.currency})<input inputMode="decimal" className={`${fieldClass} mt-1.5`} value={limit} onChange={(e) => { setLimit(e.target.value); try { localStorage.setItem(LIMIT_KEY, e.target.value); } catch { /* kept for this visit */ } }} /></label>
      </Block>
    </div>
  );
}

export function FrontierPanel({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  return <Disclosure title="Frontier telemetry" subtitle="Drift, sequential evidence, dispute timing, fee loops, geometry, topology" className="ring-1 ring-border"><Diagnostics inv={inv} open={open} /></Disclosure>;
}
