"use client";
import { MIN_RELIABLE, readout } from "@/quant/level21/calibration";
import { useMemo } from "react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import type { PanelId } from "@/lib/audit/quant-config";
import { centsToString } from "@/lib/quant/extreme/core";
import type { AuditFinding, Invoice } from "@/lib/types";
import { inference, regimeAndRecovery, tailAndForensics, timeSeries } from "@/quant/levels58";
import { pText } from "@/quant/levels58/core";
import { Disclosure, Pill } from "@/components/ui";

const pct = (v: number) => `${Math.round(v * 100)}%`;
type Money = (cents: number) => string;

/** Plain verdict first; the statistics and the formula sit under it. */
function Check({ verdict, flag, name, stats, formula }: { verdict: string; flag?: string; name: string; stats?: React.ReactNode; formula?: string }) {
  return (
    <section className="space-y-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-2"><h4 className="min-w-0 text-sm font-semibold">{verdict}</h4>{flag && <Pill tone="warn">{flag}</Pill>}</div>
      <p className="text-xs font-medium text-muted-foreground">{name}</p>
      {stats && <div className="num text-xs text-muted-foreground">{stats}</div>}
      {formula && <p className="break-words font-mono text-[11px] text-muted-foreground">{formula}</p>}
    </section>
  );
}
const Level = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="divide-y divide-border"><h3 className="pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>{children}</div>;

function Inference({ inv, m }: { inv: Invoice; m: Money }) {
  const state = useAppState();
  const r = useMemo(() => inference(inv, state.invoices), [inv, state.invoices]);
  const { boot, shift, yearly, nig } = r;
  return (
    <Level title="Level 5 · inference">
      <Check verdict={!boot ? "Too few earlier bills to give a range." : boot.lo === boot.hi ? `The usual bill has held at ${m(boot.point)}.` : `The usual bill is between ${m(boot.lo)} and ${m(boot.hi)}${boot.reliable ? "." : ", but on very little history."}`}
        name="Percentile bootstrap interval for the median" stats={boot && <>95% interval · median {m(boot.point)} · {boot.n} earlier bills · {boot.reps} seeded resamples</>} formula="CI = [Q₀.₀₂₅, Q₀.₉₇₅] of median(x*), x* drawn from x with replacement" />
      <Check verdict={!shift ? "Needs 6 bills to compare recent with earlier." : shift.p < 0.05 ? `Recent bills differ from earlier ones (typical ${m(r.earlier)} then ${m(r.recent)}).` : "No clear difference between recent and earlier bills."} flag={shift && shift.p < 0.05 ? "Shift" : undefined}
        name="Mann–Whitney U (rank-sum), recent against earlier" stats={shift && <>U = {shift.statistic} · {pText(shift.p)} · {shift.method} · {shift.n} bills</>} formula="U = Rₐ − nₐ(nₐ+1)/2" />
      <Check verdict={!yearly ? `Needs 5 months that can be compared with a year before (${r.pairs} so far).` : yearly.p < 0.05 ? "Month for month, this year differs from last year." : "Month for month, no clear change from last year."} flag={yearly && yearly.p < 0.05 ? "Year on year" : undefined}
        name="Wilcoxon signed-rank, same month a year apart" stats={yearly && <>W⁺ = {yearly.statistic} · {pText(yearly.p)} · {yearly.method} · {yearly.n} changed pairs</>} formula="W⁺ = Σ rank(|dᵢ|) over dᵢ > 0" />
      <Check verdict={!nig ? "Needs 2 earlier bills to learn this vendor's spread." : r.current > nig.hi ? `This bill is above what earlier bills lead one to expect (up to ${m(nig.hi)}).` : r.current < nig.lo ? "This bill is below the expected range." : "This bill is within the expected range."} flag={nig && r.current > nig.hi ? "Above range" : undefined}
        name="Bayesian update of this vendor's mean and variance (Normal-Inverse-Gamma)" stats={nig && <>Next bill {m(nig.mean)}, spread σ {m(nig.sigma)} · 95% predictive {m(nig.lo)} to {m(nig.hi)} (t, {nig.df} df) · assumed prior: first bill ±10%</>}
        formula="κₙ=κ₀+n, μₙ=(κ₀μ₀+nx̄)/κₙ, αₙ=α₀+n/2, βₙ=β₀+½Σ(x−x̄)²+κ₀n(x̄−μ₀)²/2κₙ" />
    </Level>
  );
}

function Series({ inv, m }: { inv: Invoice; m: Money }) {
  const state = useAppState();
  const r = useMemo(() => timeSeries(inv, state.invoices), [inv, state.invoices]);
  const { band, score } = r;
  const verdict = !band ? `Needs 4 months of bills (${r.months} so far).` : {
    above: "This month is higher than the season and the usual ups and downs explain. Check whether the rate changed.",
    below: "This month is lower than usual.",
    seasonal: "This month is high, but it is usually high at this time of year.",
    usual: "This month is within its usual ups and downs.",
  }[band.shape];
  return (
    <Level title="Level 6 · season and volatility">
      <Check verdict={verdict} flag={band?.shape === "above" ? "Above band" : undefined} name="Seasonal decomposition with EWMA variance bands"
        stats={band && <>{m(band.latest.actual)} against {m(band.lo)} to {m(band.hi)} (95%){band.latest.seasonal ? ` · season adds ${m(band.latest.seasonal)}` : r.seasonal ? "" : " · season needs 24 months in a row"}{band.garch ? ` · GARCH(1,1) α ${band.garch.alpha}, β ${band.garch.beta}: ${m(band.garch.lo)} to ${m(band.garch.hi)}` : " · GARCH needs 24 forecast errors"}</>}
        formula="x = T+S+R ;  σ²ₜ = λσ²ₜ₋₁+(1−λ)e²ₜ₋₁, λ=0.94 ;  σ²ₜ = ω+αe²ₜ₋₁+βσ²ₜ₋₁" />
      <Check verdict={!score ? "No forecasts to score yet." : `Past forecasts missed by ${m(score.mae)} on average.`} name="Forecast error, each month predicted from earlier months only"
        stats={score && <>MAE {m(score.mae)} · RMSE {m(score.rmse)} · pinball 10/50/90: {m(score.pinball10)} / {m(score.pinball50)} / {m(score.pinball90)} · {pct(score.coverage80)} inside the 80% band · {score.n} forecasts</>}
        formula="L_q = q(y−f) if y≥f, else (1−q)(f−y)" />
    </Level>
  );
}

function Tail({ inv, m }: { inv: Invoice; m: Money }) {
  const state = useAppState();
  const r = useMemo(() => tailAndForensics(inv, state.invoices), [inv, state.invoices]);
  const flagged = r.lines.filter((l) => l.flagged), { shock, benford: b, rounding: ro } = r;
  return (
    <Level title="Level 7 · tail risk and forensics">
      <Check verdict={!r.lines.length ? "No line has the 3 earlier amounts needed to test it." : flagged.length ? `${flagged.length} line${flagged.length === 1 ? " is" : "s are"} unusual even after allowing for testing several.` : "No line stands out once several lines are tested together."} flag={flagged.length ? "Unusual line" : undefined}
        name="Per-line t-test with Benjamini–Hochberg false discovery control (q ≤ 0.10)"
        stats={r.lines.length > 0 && <ul>{r.lines.map((l) => <li key={l.label}>{l.label}: {m(l.cents)} against {m(l.usual)} · t = {l.t.toFixed(2)} · {pText(l.p)} · q {l.q < 0.001 ? "< 0.001" : `= ${l.q.toFixed(3)}`}</li>)}{r.untested > 0 && <li>{r.untested} not tested (under 3 earlier amounts)</li>}</ul>}
        formula="t = (x−x̄)/(s√(1+1/n)) ;  q₍ₖ₎ = min_{j≥k} m·p₍ⱼ₎/j" />
      <Check verdict={!shock ? "Needs a vendor that bills you regularly, with 3 bills." : `In a bad month (1 in 20), your recurring bills could come to ${m(Math.max(0, shock.at95.var))} more than usual.`} name="Portfolio bill-shock Value-at-Risk and Expected Shortfall"
        stats={shock && <>{shock.vendors} vendors, usually {m(shock.usual)} together · 95%: VaR {m(shock.at95.var)}, ES {m(shock.at95.es)} · 99%: VaR {m(shock.at99.var)}, ES {m(shock.at99.es)} · if all spike at once, ES up to {m(shock.together95)} / {m(shock.together99)} · vendors drawn independently, {shock.sims} seeded runs</>}
        formula="VaR_q = inf{ℓ : P(L≤ℓ) ≥ q} ;  ES_q = mean of the worst (1−q) share of L" />
      <Check verdict={!b ? `First-digit check needs 100 line amounts (${r.amounts} so far).` : b.conformity === "nonconforming" ? "First digits of the amounts do not follow the usual natural pattern. This alone proves nothing." : "First digits of the amounts follow the usual pattern."}
        name="Benford's Law" stats={b && <>χ² = {b.chi2.toFixed(2)} (8 df, {pText(b.p)}) · MAD = {b.mad.toFixed(4)} ({b.conformity}) · n = {b.n}</>} formula="P(d) = log₁₀(1+1/d) ;  MAD = Σ|observed−expected|/9" />
      <Check verdict={!ro ? "No fee lines to check." : ro.repeated.length ? "Some fees repeat to the cent. That is normal for flat fees." : "No fee repeats three times or more."}
        name="Repeated and round fee amounts" stats={ro && <>{ro.n} fees · {pct(ro.wholeShare)} end in .00 · {pct(ro.halfShare)} in .00 or .50{ro.repeated.slice(0, 3).map((x) => ` · ${m(x.cents)} × ${x.count}`)}</>} />
    </Level>
  );
}

function RegimeAndValue({ inv, open, m }: { inv: Invoice; open: AuditFinding[]; m: Money }) {
  const state = useAppState();
  const r = useMemo(() => regimeAndRecovery(inv, state, open, today()), [inv, state, open]);
  const { regime, value: v } = r, what = r.useFees ? "Fees" : "Bills";
  return (
    <Level title="Level 8 · regimes and dispute value">
      <Check verdict={!regime ? `Needs 6 months of bills (${r.months} bills so far).` : regime.state === "fee-creep" ? `${what} have been creeping up.` : regime.creep > 0.5 ? `Too early to tell whether ${what.toLowerCase()} are creeping up.` : `No sustained creep seen in ${what.toLowerCase()}.`} flag={regime?.state === "fee-creep" ? "Fee creep" : undefined}
        name="Two-state regime filter: stable against fee creep" stats={regime && <>P(creep) = {pct(regime.creep)} · {regime.n} months of {r.useFees ? "fee totals" : "bill totals"} · assumed: states persist 90%, creep 3% a month</>}
        formula="P(Sₜ=c|y₁..ₜ) ∝ N(yₜ; δ, σ²)·[0.9·Pₜ₋₁ + 0.1·(1−Pₜ₋₁)]" />
      <Check verdict={!v ? "Nothing in dispute on this bill." : `Disputing ${m(v.claimCents)} is worth about ${m(v.ev)} on average.`} name="Expected recovery value (Beta model, seeded Monte Carlo)"
        stats={v && <>Recovery at the 10th / 50th / 90th percentile: {m(v.p10)} / {m(v.p50)} / {m(v.p90)} · {readout(v.winMean, v.cases).state === "OK" ? <>nothing back in {pct(v.nothing)} of {v.sims} runs · win chance {pct(v.winMean)} (90% credible {pct(v.winLo)} to {pct(v.winHi)}), share returned {pct(v.shareMean)}</> : `no win percentage below ${MIN_RELIABLE} closed cases`} · {v.cases ? `${v.cases} closed case${v.cases === 1 ? "" : "s"} with this vendor plus assumed odds` : "assumed odds only, no closed case with this vendor"}</>}
        formula="π ~ Beta(4π₀+wins, 4(1−π₀)+losses) ;  EV = claim·E[π]·E[s]" />
    </Level>
  );
}

export function Levels58Panel({ inv, open, panels }: { inv: Invoice; open: AuditFinding[]; panels: Record<PanelId, boolean> }) {
  if (!panels.l5 && !panels.l6 && !panels.l7 && !panels.l8) return null;
  const m: Money = (c) => formatMoney(centsToString(c), inv.currency);
  return (
    <Disclosure title="Technical Proof / Quant Audit: Levels 5 to 8" subtitle="Likely range, season, tail risk, fee creep and what a dispute is worth" className="ring-1 ring-border">
      <div className="space-y-5" data-testid="levels58-panel">
        <p className="text-xs text-muted-foreground">Estimates from your own saved bills, worked out on this device. They never create findings or change totals, and none of them proves an error.</p>
        {panels.l5 && <Inference inv={inv} m={m} />}{panels.l6 && <Series inv={inv} m={m} />}{panels.l7 && <Tail inv={inv} m={m} />}{panels.l8 && <RegimeAndValue inv={inv} open={open} m={m} />}
      </div>
    </Disclosure>
  );
}
