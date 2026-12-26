"use client";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import type { AuditFinding, Invoice } from "@/lib/types";
import { drift, geometry, ledgerShape, stopping, topology, wealth } from "@/quant/frontier";
import { Disclosure, fieldClass, Pill } from "@/components/ui";
import { sound } from "@/quant/level19/stable";

const LIMIT_KEY = "overbill:approval-limit";
const readLimit = () => { try { return localStorage.getItem(LIMIT_KEY) ?? ""; } catch { return ""; } };
const n = (v: number, d = 2) => v.toFixed(d);

/* Plain heading first; the method name stays underneath for CPAs and auditors who want to cite it. */
const PLAIN: Record<string, string> = {
  "Billing regimes (DPMM clusters, orphan probability)": "Does this bill fit a known pattern?",
  "Billing shape drift (Wasserstein W₂)": "Has the billing pattern shifted?",
  "Cheeger conductance h(G)": "How tangled are the fees?",
  "Dispute timing (optimal stopping)": "Best time to dispute",
  "Fee loops (Hodge decomposition)": "Fees that charge each other",
  "Fisher-Rao distance": "How far this bill is from usual",
  "Hawkes branching multiplier": "Do charges trigger more charges?",
  "HJB optimal action and value (Vt)": "Recommended next action",
  "Hurst persistence (H) of the unit price": "Is the unit price drifting?",
  "Lévy lead-lag area": "Which charge moves first?",
  "Marchenko–Pastur spike count (λk > λ+)": "Unusual patterns across lines",
  "Net transfer entropy (ΔTE, base → fees)": "Do base charges drive the fees?",
  "Particle-filter hidden creep rate": "Estimated hidden price creep",
  "Recent batch shift (kernel MMD)": "Recent bills vs. earlier bills",
  "Regime-adaptive conformal interval": "Expected range for this bill",
  "Risk Delta / Gamma": "How sensitive the total is to price changes",
  "RPCA sparse overcharge support": "Lines that stand out from the rest",
  "Schrödinger off-martingale leakage": "Unexplained drift in line totals",
  "Sequential evidence (e-value wealth)": "Strength of evidence over time",
  "Shape of the history (persistent homology)": "Shape of the billing history",
  "Signature MMD": "Month-to-month path comparison",
  "Stackelberg equilibrium demand (s*)": "Likely vendor response to a dispute",
  "Stein discrepancy and Cornish–Fisher tail VaR": "Worst-case size of an unusual bill",
  "Upper tail dependence (λU)": "Do big charges arrive together?",
  "Wasserstein-DRO worst-case exposure": "Worst-case exposure per bill",
};

export function Block({ title, value, flag, children }: { title: string; value: string; flag?: string; children: React.ReactNode }) {
  const plain = PLAIN[title];
  return (
    <section className="space-y-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2"><h4 className="min-w-0 text-sm font-semibold">{plain ?? title}{plain && <span className="block text-xs font-normal text-muted-foreground">{title}</span>}</h4>{flag && <Pill tone="warn">{flag}</Pill>}</div>
      <p className="num text-sm font-medium">{value}</p>
      <div className="text-xs text-muted-foreground">{children}</div>
    </section>
  );
}

function Diagnostics({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const state = useAppState();
  const [limit, setLimit] = useState(readLimit);
  const [debit, setDebit] = useState("");
  const fixed = useMemo(() => ({ d: sound(drift(inv, state.invoices)), w: wealth(inv, state.invoices), g: sound(geometry(inv, state.invoices)), h: sound(ledgerShape(inv, state)) }), [inv, state]);
  const t = useMemo(() => topology(inv, state.invoices, Number(limit.replace(",", ".")) || 0), [inv, state.invoices, limit]);
  const s = stopping(inv, state, open, today(), debit);
  const { d, w, g, h } = fixed;
  const m = (v: number) => formatMoney(v.toFixed(2), inv.currency);
  return (
    <div className="divide-y divide-border" data-testid="frontier-panel">
      <p className="pb-3 text-xs text-muted-foreground">Research diagnostics on this vendor’s saved bills. They never create findings or change totals, and a flag is a reason to look, not proof of an error.</p>

      <Block title="Billing shape drift (Wasserstein W₂)" flag={d?.drifted ? "Shape changed" : undefined} value={d ? `W₂ ${n(d.distance, 3)} (unsmoothed ${n(d.exact, 3)}), usual up to ${n(d.limit, 3)}` : "Needs 4 earlier bills"}>
        How far the spread of line amounts has moved, on a log scale. It can move when the average and median do not.
      </Block>

      <Block title="Sequential evidence (e-value wealth)" flag={w.crossedAt >= 0 ? "Crossed threshold" : undefined} value={`Wealth ${n(w.last.wealth)} of ${w.threshold} after ${w.steps.length} bill${w.steps.length === 1 ? "" : "s"} (this bill p = ${n(w.last.p)})`}>
        Bets that totals keep ranking unusually high. If bills came in no particular order, the chance of ever reaching {w.threshold} is at most 5% for this vendor, however often you look. Ordinary price rises count too, and a short history rarely gets there.
      </Block>

      <Block title="Dispute timing (optimal stopping)" value={!s ? "Nothing in dispute" : !s.solution ? "The entered deadline has passed" : `Model suggests: ${s.solution.now} (worth about ${m(s.solution.worth)} of ${m(s.model.claim)})`}>
        {s && <>
          {s.plan && <p className="text-foreground">{s.plan.verdict === "write off" ? "Not worth pursuing on these assumptions." : s.plan.verdict === "wait" ? "Waiting stays best until the horizon ends." : `${s.plan.action} on ${s.plan.on} if the offer has not changed.`}{s.plan.lastDay ? ` Last day: ${s.plan.lastDay}.` : ""}</p>}
          {s.solution && <p>{Object.entries(s.solution.values).map(([a, v]) => `${a} ${m(v)}`).join(" · ")}</p>}
          <p>Horizon: {s.horizon.weeks} week{s.horizon.weeks === 1 ? "" : "s"}, {s.horizon.source}. {s.hasCase ? "" : "No case yet, so this assumes you dispute today. "}Assumed odds, not measured: vendor improves {Math.round(s.model.waitUp * 100)}% a week if you wait, {Math.round(s.model.counterUp * 100)}% if you counter ({m(s.model.counterCost)}); an outside body, from day {s.model.adrFromDay}, finds for you {Math.round(s.model.winProb * 100)}% ({m(s.model.escalateCost)}).</p>
          <label className="mt-2 block max-w-56">Direct debit date, if paid that way<input type="date" className={fieldClass} value={debit} onChange={(e) => setDebit(e.target.value)} /></label>
        </>}
      </Block>

      <Block title="Fee loops (Hodge decomposition)" flag={h && h.hodge.loopShare > 0.01 ? "Circular fees" : undefined} value={h ? `Loop share ${n(h.hodge.loopShare * 100, 1)}%: curl ${n(Math.sqrt(h.hodge.energy.curl))}, harmonic ${n(Math.sqrt(h.hodge.energy.harmonic))}, gradient ${n(Math.sqrt(h.hodge.energy.gradient))}${h.hodge.energy.gradient > 0 ? `; curl / gradient ${n(Math.sqrt(h.hodge.energy.curl / h.hodge.energy.gradient))}` : ""}` : `No fee lines in ${inv.currency}`}>
        All vendors in {inv.currency}. Money flows one way (gradient) unless a fee line names another vendor and closes a loop: short loops are curl, longer ones harmonic.
      </Block>

      <Block title="Fisher-Rao distance" value={g ? `${n(g.distance)} for the bill total${g.taxDistance === null ? "" : `, ${n(g.taxDistance)} for the tax share`}` : "Needs 3 earlier bills"}>
        How far this one bill moves the vendor’s fitted model after one natural-gradient step. 0 means no movement; larger is more surprising.
      </Block>

      <Block title="Shape of the history (persistent homology)" flag={t.split ? "Possible split billing" : undefined} value={t.shape ? `${t.shape.clusters} cluster${t.shape.clusters === 1 ? "" : "s"} (H₀), ${t.shape.loops} lasting loop${t.shape.loops === 1 ? "" : "s"} (H₁, longest ${n(t.shape.longest)}), changed ${n(t.shape.change)} with this bill` : "Needs 5 bills"}>
        <p>Points are amount, days since the last bill and tax share. A loop means the billing cycles through states. It does not by itself show splitting.</p>
        {t.split && <p className="mt-1 text-foreground">{t.split.amounts.map(m).join(" + ")} = {m(t.split.total)} between {t.split.dates[0]} and {t.split.dates.at(-1)}, each under your limit.</p>}
        <label className="mt-3 block max-w-56">Approval limit to test for splitting ({inv.currency})<input inputMode="decimal" className={`${fieldClass} mt-1.5`} value={limit} onChange={(e) => { setLimit(e.target.value); try { localStorage.setItem(LIMIT_KEY, e.target.value); } catch { /* kept for this visit */ } }} /></label>
      </Block>
    </div>
  );
}

export function FrontierPanel({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  return <Disclosure title="Frontier telemetry" subtitle="Drift, sequential evidence, dispute timing, fee loops, geometry, topology" keepMounted lazy className="ring-1 ring-border"><Diagnostics inv={inv} open={open} /></Disclosure>;
}
