"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { centsToString } from "@/lib/quant/extreme/core";
import type { AuditFinding, Invoice } from "@/lib/types";
import { billingFlow, billingRegimes, billingSpectrum, holdPolicy, priceRoughness, tailDiscrepancy } from "@/quant/frontier4";
import { ASSUMED, COOP_NAMES } from "@/quant/frontier4/hjbControl";
import { Disclosure } from "@/components/ui";
import { Block } from "./frontier-panel";
import { consumeFrontier4, OPEN_FRONTIER4 } from "./frontier4-open";
import { sound } from "@/quant/level19/stable";

const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;
const bits = (v: number) => `${v.toFixed(3)} bits`;

function Diagnostics({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const state = useAppState();
  const r = useMemo(() => ({
    s: sound(billingSpectrum(inv, state.invoices)), f: billingFlow(inv, state.invoices), h: sound(priceRoughness(inv, state.invoices)),
    c: sound(holdPolicy(inv, state, open, today())), d: billingRegimes(inv, state.invoices), t: tailDiscrepancy(inv, state.invoices),
  }), [inv, state, open]);
  const { s, f, h, c, d, t } = r;
  const m = (cents: number) => formatMoney(centsToString(cents), inv.currency);
  const money = (v: number) => formatMoney(v.toFixed(2), inv.currency);
  const sp = s?.out, fl = f.out, ro = h?.out, rg = d.out;
  return (
    <div className="divide-y divide-border" data-testid="frontier4-panel">
      <p className="pb-3 text-xs text-muted-foreground">Research diagnostics on a short history. They never create findings or change totals, and nothing here proves an error or wrongdoing.</p>

      <Block title="Marchenko–Pastur spike count (λk > λ+)" flag={sp && sp.spikes > 0 ? "Shared factor" : undefined}
        value={!s ? "No bills yet" : !sp ? `Needs 6 month-to-month changes across 2+ vendors (${s.periods} so far)` : `${sp.spikes} spike${sp.spikes === 1 ? "" : "s"} · λ1 = ${sp.eigenvalues[0].toFixed(2)} vs edge ${sp.edges.upper.toFixed(2)}`}>
        {sp && <>{sp.spikes > 0 ? `One pattern moves ${s!.names.join(", ")} together and holds ${pct(sp.spikeShare)} of all variation, more than random noise would.` : "The vendors’ month-to-month changes look like independent noise."} {sp.p} vendors × {sp.T} months; noise stays below {sp.edges.twUpper.toFixed(2)} (bulk edge {sp.edges.upper.toFixed(2)} plus a finite-sample allowance). A shared pattern can be a season or a price index, not only a surcharge.</>}
      </Block>

      <Block title="Net transfer entropy (ΔTE, base → fees)" flag={fl && fl.leader === "x" ? "Base leads fees" : undefined}
        value={fl ? `${fl.delta >= 0 ? "+" : ""}${bits(fl.delta)} (base→fees ${bits(fl.xy.te)}, fees→base ${bits(fl.yx.te)})` : `Needs 10 bills from this vendor (${f.n} so far)`}>
        {fl && <>{fl.leader === "x" ? "Knowing the last base charge helps predict the next bill’s fees beyond what past fees alone say." : fl.leader === "y" ? "Past fees help predict the next base charge, not the other way round." : "Neither series reliably predicts the other."} Shuffle test p = {fl.xy.p.toFixed(2)} forward, {fl.yx.p.toFixed(2)} back, over {fl.n} bills split into low/high. Prediction, not proof of cause.</>}
      </Block>

      <Block title="Hurst persistence (H) of the unit price" flag={ro && ro.texture === "persistent" ? "Rate drifting" : undefined}
        value={ro ? `H = ${ro.H.toFixed(2)} · ${ro.texture}` : h ? `Needs 16 priced bills for “${h.line}” (${h.n} so far)` : "Needs one priced line on 16 bills"}>
        {ro && h && <>{ro.texture === "persistent" ? "Moves tend to continue: a price that rose keeps rising." : ro.texture === "anti-persistent" ? "Moves tend to reverse: the price oscillates around its trend." : "Moves look like a random walk."} Variogram {ro.hVariogram.toFixed(2)}, rescaled range {ro.hRS.toFixed(2)}. {ro.halfLife ? `A gap from the trend halves in about ${ro.halfLife.toFixed(1)} bills.` : "A gap from the trend does not shrink."} Expected change over the next {h.ahead} bills: {h.drift >= 0 ? "+" : "−"}{Math.abs(h.drift).toFixed(2)} on {h.last.toFixed(2)}.</>}
      </Block>

      <Block title="HJB optimal action and value (Vt)" flag={c && !c.expired && c.action !== "Hold" ? c.action : undefined}
        value={!c ? "Nothing in dispute" : c.expired ? "Every deadline has passed" : `${c.action} · Vt = ${m(c.value)} of ${m(c.claimCents)}`}>
        {c && !c.expired && <>
          <p>Best expected result from here, week {Math.floor(c.elapsedDays / 7)} of {c.weeks} ({c.source}): hold {c.q.Hold === null ? "–" : m(c.q.Hold)} · dispute {c.q.Dispute === null ? "–" : m(c.q.Dispute)} · settle {c.q.Settle === null ? "–" : m(c.q.Settle)} · escalate {c.q.Escalate === null ? "too late" : m(c.q.Escalate)}.</p>
          <p className="mt-1">Vendor looks {COOP_NAMES[c.coop.level]} ({c.coop.cases} past case{c.coop.cases === 1 ? "" : "s"}); {c.level} of 4 quarters still pending. Assumed odds and costs, not measured: late fee {pct(ASSUMED.penaltyRate, 1)} a week, dispute round {m(ASSUMED.disputeCostCents)}, escalation {m(ASSUMED.escalateCostCents)} and {ASSUMED.escalateWeeks} weeks.</p>
        </>}
      </Block>

      <Block title="Billing regimes (DPMM clusters, orphan probability)" flag={rg && rg.orphan! > 0.5 ? "New regime" : undefined}
        value={rg ? `${rg.kMean.toFixed(1)} clusters (most likely ${rg.kMode}) · orphan ${pct(rg.orphan!)}` : `Needs 6 earlier bills from this vendor (${d.n} so far)`}>
        {rg && <>{rg.orphan! > 0.5 ? "This bill does not fit any usual pattern of this vendor’s bills." : "This bill fits a usual pattern of this vendor’s bills."} Compares amount against usual, tax rate, fee share and time since the last bill; {rg.n} earlier bills is a small sample, and a new regime is always possible (α = {rg.alpha}).</>}
      </Block>

      <Block title="Stein discrepancy and Cornish–Fisher tail VaR" flag={t.over ? "Above the tail" : undefined}
        value={t.tail ? `95% tail ${money(t.tail.varCf)} (plain normal ${money(t.tail.varNormal)})${t.ksd ? ` · KSD² ${t.ksd.ksd2.toFixed(4)}` : ""}` : `Needs 8 earlier bills from this vendor (${t.n} so far)`}>
        {t.tail && <>{t.over ? `This bill (${money(t.current)}) is above` : `This bill (${money(t.current)}) is within`} the skew-adjusted 95% level from earlier bills (skew {t.tail.skew.toFixed(2)}, excess kurtosis {t.tail.exKurt.toFixed(2)}{t.tail.valid ? "" : "; expansion unusable, normal level shown"}). {t.ksd ? `Against a ${t.ksd.kind} fit, ${t.ksd.p < 0.05 ? "earlier bills do not follow it well" : "earlier bills follow it well enough"} (p = ${t.ksd.p.toFixed(2)}).` : ""}</>}
      </Block>
    </div>
  );
}

export function Frontier4Panel({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const [asked, setAsked] = useState(0);
  const wanted = useSearchParams().get("check") === "4"; // the palette link survives the page remounting
  const [initial] = useState(() => consumeFrontier4() || wanted);
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef(wanted);
  useEffect(() => { if (wanted && !seen.current) setAsked((n) => n + 1); seen.current = wanted; }, [wanted]);
  useEffect(() => {
    const on = () => { setAsked((n) => n + 1); };
    window.addEventListener(OPEN_FRONTIER4, on);
    return () => window.removeEventListener(OPEN_FRONTIER4, on);
  }, []);
  useEffect(() => { if (initial || asked) box.current?.scrollIntoView({ block: "start" }); }, [initial, asked]);
  return <div ref={box} className="scroll-mt-20"><Disclosure key={asked} defaultOpen={initial || asked > 0} title="Forensic: spectrum, information flow, control, regimes" subtitle="Unusual line patterns, what drives fees, price drift, next action, billing patterns, worst case" keepMounted lazy className="ring-1 ring-border"><Diagnostics inv={inv} open={open} /></Disclosure></div>;
}
