"use client";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { escalationFor } from "@/lib/escalation";
import type { Invoice } from "@/lib/types";
import { conformalBand, HALF_LIFE, kernelShift, lineLeakage, pathShape, sensitivity, stressBound, WINDOW } from "@/quant/frontier2";
import { areaTake, bandMissTake, batchTake, leakageTake, pathTake, sensitivityTake, stressTake } from "@/lib/quant/takeaways";
import { Disclosure } from "@/components/ui";
import { Block } from "./frontier-panel";

const n = (v: number, d = 2) => v.toFixed(d);

function Diagnostics({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const all = state.invoices;
  const rec = state.recovery.find((r) => r.invoiceId === inv.id && r.status !== "dismissed" && r.status !== "recovered");
  const path = pathShape(inv, all), band = conformalBand(inv, all), dro = stressBound(inv, all), leak = lineLeakage(inv, all), shift = kernelShift(inv, state);
  const greek = sensitivity(inv, all, (rec && escalationFor(rec, today())?.daysSinceSent) || 0);
  const m = (v: number) => formatMoney((Math.abs(v) < 0.005 ? 0 : v).toFixed(2), inv.currency);
  const top = leak && [...leak.flows].sort((a, b) => b.drift - a.drift)[0];
  const worstMove = dro && [...dro.scenario].sort((a, b) => b.mass * (b.to - b.from) - a.mass * (a.to - a.from))[0];
  return (
    <div className="divide-y divide-border" data-testid="frontier2-panel">
      <p className="pb-3 text-xs text-muted-foreground">Research diagnostics on a short history. They never create findings or change totals, and nothing here proves an error.</p>

      <Block title="Lévy lead-lag area" take={areaTake(path.area)} value={path.area === null ? "Needs 3 bills, with changes in both base charges and fees" : `${n(path.area)} on a scale of -1 to 1`}>
        Above 0, base charges tend to move first and fees follow; below 0, fees move first.
      </Block>

      <Block title="Signature MMD" take={pathTake(path.mmd ? path.mmd.unusual : null)} flag={path.mmd?.unusual ? "Unusual path" : undefined} value={path.mmd ? `${n(path.mmd.distance)}, usual up to ${n(path.mmd.limit)}` : "Needs 6 earlier bills"}>
        How unlike earlier stretches the last {WINDOW} bills are, counting the order in which total, tax share and line count moved.
      </Block>

      <Block title="Regime-adaptive conformal interval" take={bandMissTake(band ? band.miss : null)} flag={band?.miss ? "Outside range" : undefined} value={band ? `Expected ${band.hi - band.lo < 0.005 ? `exactly ${m(band.lo)}, as earlier bills did not vary` : `${m(band.lo)} to ${m(band.hi)}`}; this bill ${m(Number(inv.total))} (${band.regimes} price level${band.regimes === 1 ? "" : "s"} seen)` : "Not enough bills for a bounded range"}>
        The range predicted from earlier bills only. It aims to miss 1 time in 5 over the long run, not on any single bill.
      </Block>

      <Block title="Wasserstein-DRO worst-case exposure" take={stressTake(dro ? m(dro.worst) : null)} value={dro ? `${m(dro.worst)} per bill above ${m(dro.usual)} (observed ${m(dro.empirical)})` : "Needs 3 earlier bills"}>
        {dro && <>The average excess if the real billing pattern sat within {m(dro.epsilon)} of your {dro.n} bills, capped at twice the largest.{worstMove ? ` Worst case: ${n(worstMove.mass * 100, 1)}% of bills move from ${m(worstMove.from)} to ${m(worstMove.to)}.` : ""}</>}
      </Block>

      <Block title="Schrödinger off-martingale leakage" take={leakageTake(leak ? leak.total : null)} value={leak ? `${formatMoney(leak.total.toFixed(2), inv.currency, { signed: true })} in line totals against ${leak.against}` : "Needs an earlier bill"}>
        {leak && <>The part of the change that reshuffling between lines cannot explain.{leak.total > 0.005 && top ? ` Most is attributed to the line usually at ${m(top.from)} (${m(top.drift)}).` : ""} {leak.bridge?.converged ? "The rest fits a fair reshuffle." : "No fair reshuffle was found for the rest."}</>}
      </Block>

      <Block title="Recent batch shift (kernel MMD)" take={batchTake(shift ? shift.p : null)} flag={shift && shift.p < 0.05 ? "Distribution shifted" : undefined} value={shift ? `MMD² ${n(shift.unbiased, 3)}, p ≈ ${n(shift.p, 3)}, top spectrum ${shift.spectrum.slice(0, 3).map((v) => n(v, 3)).join(" / ")}` : "Needs 8 bills, 5 of them undisputed"}>
        Compares your latest bills with earlier undisputed ones. With samples this small the p-value is only a guide.
      </Block>

      <Block title="Risk Delta / Gamma" take={sensitivityTake(!!greek)} value={greek ? `Risk ${m(greek.risk.v)}: +1% price ${m(greek.risk.g[0] / 100)}, +1% quantity ${m(greek.risk.g[1] / 100)}, +1 point tax ${m(greek.risk.g[2] / 100)}` : "Needs an earlier bill"}>
        {greek && <>
          <p>Gamma (price) {m(greek.risk.H[0][0] / 1e4)} per 1% squared; cross-gamma (price × quantity) {m(greek.risk.H[0][1] / 1e4)}.</p>
          <p>Expected recovery {m(greek.recovery.v)}: +1% price {m(greek.recovery.g[0] / 100)}, one more day of delay {m(greek.recovery.g[3])}. Assumes a win chance that halves every {HALF_LIFE} days, not a measured rate; risk is smoothed, so it is not exactly 0 when nothing is over.</p>
        </>}
      </Block>
    </div>
  );
}

export function Frontier2Panel({ inv }: { inv: Invoice }) {
  return <Disclosure title="Level-2 frontier" subtitle="Path signatures, conformal range, stress bound, leakage, kernel shift, sensitivities" className="ring-1 ring-border"><Diagnostics inv={inv} /></Disclosure>;
}
