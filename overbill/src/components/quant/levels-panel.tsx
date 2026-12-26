"use client";
import { MIN_RELIABLE, readout } from "@/quant/level21/calibration";
import { formatMoney } from "@/lib/audit/money";
import { fmtDate } from "@/lib/format";
import { centsToString } from "@/lib/quant/extreme/core";
import { Disclosure } from "@/components/ui";
import type { Invoice } from "@/lib/types";
import { CUSUM } from "@/quant/levels/cusum";
import { Block } from "./frontier-panel";
import { useLevelAudit } from "./level-verdicts";

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

function Figures({ inv }: { inv: Invoice }) {
  const a = useLevelAudit(inv);
  const m = (c: number) => formatMoney(centsToString(c), inv.currency);
  const sm = (c: number) => formatMoney(centsToString(c), inv.currency, { signed: true });
  const { latest: k, drift: d, segments: g, tail: t, split: s, proof: p, hazard: h } = a;
  const peak = d ? Math.max(...d.up, 0) : 0;
  return (
    <div className="divide-y divide-border" data-testid="levels-panel">
      <Block title="Kalman filter (local level + drift)" value={k && a.bills >= 3 ? `Predicted ${m(k.predicted)} · innovation ${sm(k.innovation)} (z = ${k.z.toFixed(2)})` : `Needs 3 bills from this vendor (${a.bills} so far)`}>
        {k && a.bills >= 3 && <><p>ℓₜ = ℓₜ₋₁ + βₜ₋₁ + η, βₜ = βₜ₋₁ + ζ, yₜ = ℓₜ + ε. 95% band {m(k.lo)} to {m(k.hi)}; level {m(k.level)}, drift {sm(k.drift)} a bill. One step per bill, whatever the gap between them.</p>
          <ul className="num mt-2 space-y-0.5">{a.steps.slice(-6).map((x, i, all) => { const at = a.bills - all.length + i; return <li key={at}>{fmtDate(a.dates[at])}: {m(x.observed)} against {m(x.lo)} to {m(x.hi)} ({sm(x.innovation)})</li>; })}</ul></>}
      </Block>
      <Block title="CUSUM sequential drift" flag={d?.alarm ? (d.alarm.direction === "up" ? "Creeping up" : "Drifting down") : undefined}
        value={!d ? `Needs 6 bills (${a.bills} so far)` : d.alarm ? `Crossed at ${fmtDate(a.dates[d.alarm.at])}, run began ${fmtDate(a.dates[d.alarm.start])}` : "No sustained drift"}>
        {d && <>Sₜ = max(0, Sₜ₋₁ + z − {CUSUM.slack}), limit {CUSUM.limit}, |z| capped at {CUSUM.cap}. Baseline {m(d.baseline)}, σ = {m(Math.round(d.sigma))}, highest upward sum {peak.toFixed(2)}.{d.alarm ? ` Total away from baseline since the run began: ${sm(d.alarm.excessCents)}.` : ""}</>}
      </Block>
      <Block title="Billing regimes (penalised segmentation)" value={a.bills < 4 ? `Needs 4 bills (${a.bills} so far)` : `${g.length} regime${g.length === 1 ? "" : "s"}`}>
        {a.bills >= 4 && <><p>Minimises Σ (y − segment mean)² + 3σ² ln n per segment, exactly, after a median-of-3 pass that removes lone spikes. A change needs two bills to show.</p>
          <ul className="num mt-2 space-y-0.5">{g.map((x) => <li key={x.start}>{fmtDate(a.dates[x.start])} to {fmtDate(a.dates[x.end])}: {m(x.levelCents)}</li>)}</ul></>}
      </Block>
      <Block title="Peaks over threshold (GPD tail)" value={t ? `95% VaR ${(t.varBp / 10_000).toFixed(2)}× usual · ES ${t.esBp === null ? "unbounded" : `${(t.esBp / 10_000).toFixed(2)}×`}` : "Needs 10 unusually high bills, usually 40 or more bills in all"}>
        {t && <>ξ = {t.shape.toFixed(3)}, β = {t.scale.toFixed(3)}, threshold {(t.thresholdBp / 10_000).toFixed(2)}×, {t.exceedances} of {t.n} bills above it.{a.ratioBp !== null && a.usual > 0 ? ` This bill is ${(a.ratioBp / 10_000).toFixed(2)}× the usual ${m(a.usual)}; chance of one higher ${pct(t.above(a.ratioBp))}.` : ""} All vendors in {inv.currency}, each against its own usual.</>}
      </Block>
      <Block title="Shapley decomposition of the change" value={s ? `${sm(s.deltaCents)} since ${a.previousNumber}` : "No earlier bill from this vendor"}>
        {s && <><p>Per matched line, price φ = Δp(q₀ + q₁)/2 and usage φ = Δq(p₀ + p₁)/2, in exact integers.</p>
          <p className="num mt-1">{sm(s.rateCents)} price {" "}+ {sm(s.usageCents)} usage + {sm(s.newLinesCents)} new or removed + {sm(s.taxSurchargeCents)} tax and surcharges + {sm(s.otherCents)} unexplained = {sm(s.deltaCents)}</p></>}
      </Block>
      <Block title="Interval-arithmetic rounding proof" flag={p?.verdict === "impossible" ? "Cannot be reached" : undefined}
        value={p ? `${m(p.totalCents)} ${p.verdict === "impossible" ? "∉" : "∈"} [${m(p.minCents)}, ${m(p.maxCents)}]` : "Needs readable lines"}>
        {p && <>{p.verdict === "reproduced" ? `Reproduced by ${p.rules.slice(0, 3).join("; ")}${p.rules.length > 3 ? ` and ${p.rules.length - 3} more` : ""}.` : p.verdict === "within-bounds" ? "No single rounding rule gives it, but a mix of rules could." : `Outside every rounding of the printed figures by ${m(p.gapCents)}. A price printed with fewer decimals than the vendor uses, or a misread line, can cause this.`} Bounds: every step rounded down, then every step rounded up.</>}
      </Block>
      <Block title="Price-rise survival (hazard)" value={!h ? "Needs 3 past price rises on flat-priced vendors" : readout(h.probability, h.n).state !== "OK" ? `Too few price histories for a percentage (${h.n} of ${MIN_RELIABLE})` : `P(rise within ${h.horizonMonths} months) = ${pct(h.probability)}`}>
        {h && <>1 − S(t + {h.horizonMonths}) / S(t) at t = {h.flatMonths} months flat, {h.method}, from {h.rises} rises. An estimate from your own bills only.</>}
      </Block>
    </div>
  );
}

export function LevelsPanel({ inv }: { inv: Invoice }) {
  return <Disclosure title="Technical Proof / Quant Audit" subtitle="State space, change points, tail risk, exact split, rounding proof, rise odds" className="ring-1 ring-border"><Figures inv={inv} /></Disclosure>;
}
