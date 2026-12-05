"use client";
import { useMemo } from "react";
import { formatMoney } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { centsToString } from "@/lib/quant/extreme/core";
import type { AuditFinding, Invoice } from "@/lib/types";
import { disputeGame, feeCascade, hiddenRate, jointTail, sparseSupport, vendorGraph } from "@/quant/frontier3";
import { GAME } from "@/quant/frontier3/stackelbergDispute";
import { Disclosure } from "@/components/ui";
import { Block } from "./frontier-panel";

const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;

function Diagnostics({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const state = useAppState();
  const r = useMemo(() => ({ s: sparseSupport(inv, state.invoices), h: feeCascade(inv, state), t: jointTail(inv, state.invoices), p: hiddenRate(inv, state.invoices), g: vendorGraph(inv, state.invoices) }), [inv, state]);
  const game = useMemo(() => disputeGame(inv, state.invoices, open), [inv, state.invoices, open]);
  const { s, h, t, p, g } = r;
  const m = (cents: number) => formatMoney(centsToString(cents), inv.currency);
  return (
    <div className="divide-y divide-border" data-testid="frontier3-panel">
      <p className="pb-3 text-xs text-muted-foreground">Research diagnostics on a short history. They never create findings or change totals, and nothing here proves an error or wrongdoing.</p>

      <Block title="RPCA sparse overcharge support" flag={s?.entries.length ? "Unusual amounts" : undefined} value={!s ? "Needs 4 bills with 2 kinds of line" : s.entries.length ? `${m(s.cents)} above the usual pattern` : "Nothing above the usual pattern"}>
        {s && <><p>{s.entries.slice(0, 3).map((e) => `${e.label}: ${m(e.cents)} of ${m(e.billed)}`).join(" · ")}</p><p>Splits {s.rows} bills from this vendor × {s.columns} line wordings into a repeating pattern (rank {s.rank}) and one-off amounts. New or rare lines also count as one-off.{s.converged ? "" : " The split did not fully settle."}</p></>}
      </Block>

      <Block title="Hawkes branching multiplier" flag={h.fit && h.fit.eta > 0.5 ? "Fees cluster" : undefined} value={h.fit ? `×${h.fit.multiplier.toFixed(2)} (η = ${h.fit.eta.toFixed(2)})` : `Needs 5 fee or dispute events on 3 dates (${h.count} so far)`}>
        {h.fit && <>On this model, one fee event comes with {(h.fit.multiplier - 1).toFixed(2)} follow-on events on average; the effect halves in {Math.round(h.fit.halfLife)} days. It shows timing, not cause.</>}
      </Block>

      <Block title="Upper tail dependence (λU)" flag={t && t.top.gumbelLambdaU > 0.5 ? "Surge together" : undefined} value={t ? `${t.top.gumbelLambdaU.toFixed(2)} for ${t.top.a} and ${t.top.b}` : "Needs 8 bills where at least 2 of base, fees and tax vary"}>
        {t && <>When one is unusually high, roughly the chance the other is too, assuming a Gumbel copula (τ = {t.top.tau.toFixed(2)}; best fit here: {t.top.best.family}, upper {t.top.best.lambdaU.toFixed(2)}, lower {t.top.best.lambdaL.toFixed(2)}). {t.n} bills is a very small sample.</>}
      </Block>

      <Block title="Particle-filter hidden creep rate" flag={p && p.last.jump > 0.5 ? "Likely price jump" : undefined} value={p ? `${pct(p.last.creep.mean, 2)} per bill (90% range ${pct(p.last.creep.lo, 2)} to ${pct(p.last.creep.hi, 2)})` : "Needs one priced line on 4 bills"}>
        {p && <>Line “{p.line}” over {p.n} bills: underlying price about {pct(p.last.rate.mean, 1)} of its early level; chance of a jump on this bill {pct(p.last.jump)}.</>}
      </Block>

      <Block title="Cheeger conductance h(G)" flag={g?.out && g.out.conductance < 0.1 ? "Tight cluster" : undefined} value={g?.out ? `h ≤ ${g.out.conductance.toFixed(2)} (bounds ${g.out.lower.toFixed(2)} to ${g.out.upper.toFixed(2)})` : "Needs 2 vendors that share line wording"}>
        {g?.out && <>Lower means a group of vendors is more cut off from the rest: {g.cluster.join(", ") || "line wordings only"}. {g.parts} separate group{g.parts === 1 ? "" : "s"} in {inv.currency}. Shared wording is common and is not a sign of collusion by itself.</>}
      </Block>

      <Block title="Stackelberg equilibrium demand (s*)" value={!game ? "Nothing in dispute" : game.credible ? `${m(game.demandCents)} of ${formatMoney(game.claim, inv.currency)}` : "No credible demand on these assumptions"}>
        {game && <>
          <p>Evidence signal σ = {game.sigma.toFixed(2)}. {game.credible ? `Do not accept under ${m(game.minCredibleCents)}. ${game.disclose ? "Showing your evidence raises the demand" : "Showing your evidence adds nothing here"} (shown ${m(game.disclosedCents)}, held back ${m(game.withheldCents)}).` : "Contesting would cost more than it is likely to return."}</p>
          <p>Assumed, not measured: vendor cost {m(GAME.vendorCostCents)}, your cost {m(GAME.userCostCents)}, win chance {pct(GAME.winIfNoEvidence)} to {pct(GAME.winIfFullEvidence)} as σ goes from 0 to 1.</p>
        </>}
      </Block>
    </div>
  );
}

export function Frontier3Panel({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  return <Disclosure title="Level-3 frontier" subtitle="Robust PCA, fee cascades, joint tails, hidden creep, vendor graph, dispute game" className="ring-1 ring-border"><Diagnostics inv={inv} open={open} /></Disclosure>;
}
