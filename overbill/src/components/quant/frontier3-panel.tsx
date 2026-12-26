"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { centsToString, toCents } from "@/lib/quant/extreme/core";
import type { AuditFinding, Invoice } from "@/lib/types";
import { disputeGame, feeCascade, hiddenRate, jointTail, sparseSupport, vendorGraph } from "@/quant/frontier3";
import { MAX_ETA } from "@/quant/frontier3/hawkesProcess";
import { GAME } from "@/quant/frontier3/stackelbergDispute";
import { Disclosure, fieldClass } from "@/components/ui";
import { Block } from "./frontier-panel";
import { consumeFrontier3, OPEN_FRONTIER3 } from "./frontier3-open";
import { sound } from "@/quant/level19/stable";

const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;

const KEY = "overbill:dispute-assumptions";
type Typed = { vendor: string; you: string; win: string };
const readTyped = (): Typed => { const none = { vendor: "", you: "", win: "" }; try { const v = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return { vendor: String(v?.vendor ?? ""), you: String(v?.you ?? ""), win: String(v?.win ?? "") }; } catch { return none; } };
/** A typed number, or undefined (keep the default) when empty or not a number of 0 or more. */
const typed = (v: string) => { const n = Number(v.trim().replace(",", ".")); return v.trim() && Number.isFinite(n) && n >= 0 ? n : undefined; };

function Diagnostics({ inv, open, mine, setMine }: { inv: Invoice; open: AuditFinding[]; mine: Typed; setMine: (t: Typed) => void }) {
  const state = useAppState();
  const r = useMemo(() => ({ s: sound(sparseSupport(inv, state.invoices)), h: feeCascade(inv, state), t: sound(jointTail(inv, state.invoices)), p: sound(hiddenRate(inv, state.invoices)), g: sound(vendorGraph(inv, state.invoices)) }), [inv, state]);
  const { s, h, t, p, g } = r;
  const cents = (v: string) => { const n = typed(v); return n === undefined ? undefined : toCents(n.toFixed(2)); };
  const assumed = { vendorCostCents: cents(mine.vendor), userCostCents: cents(mine.you), winIfFullEvidence: typed(mine.win) === undefined ? undefined : Math.min(100, typed(mine.win)!) / 100 };
  const game = sound(disputeGame(inv, state.invoices, open, s?.cents ?? 0, Object.fromEntries(Object.entries(assumed).filter(([, v]) => v !== undefined))));
  const field = (key: keyof Typed, label: string, usual: string) => (
    <label className="block">{label}<input inputMode="decimal" placeholder={usual} className={`${fieldClass} mt-1`} value={mine[key]}
      onChange={(e) => { const next = { ...mine, [key]: e.target.value }; setMine(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* kept for this visit */ } }} /></label>
  );
  const m = (cents: number) => formatMoney(centsToString(cents), inv.currency);
  return (
    <div className="divide-y divide-border" data-testid="frontier3-panel">
      <p className="pb-3 text-xs text-muted-foreground">Research diagnostics on a short history. They never create findings or change totals, and nothing here proves an error or wrongdoing.</p>

      <Block title="RPCA sparse overcharge support" flag={s?.entries.length ? "Unusual amounts" : undefined} value={!s ? "Needs 4 bills from this vendor" : s.entries.length ? `${m(s.cents)} above the usual pattern` : "Nothing above the usual pattern"}>
        {s && <><p>{s.entries.slice(0, 3).map((e) => `${e.label}: ${m(e.cents)} of ${m(e.billed)}`).join(" · ")}</p><p>{s.single ? `Compares ${s.rows} bills of this vendor’s one kind of line in runs of 3` : `Splits ${s.rows} bills from this vendor × ${s.columns} line wordings`} into a repeating pattern (rank {s.rank}) and one-off amounts. New or rare lines also count as one-off.{s.converged ? "" : " The split did not fully settle."}</p></>}
      </Block>

      <Block title="Hawkes branching multiplier" flag={h.fit && h.fit.eta > 0.5 ? "Fees cluster" : undefined} value={h.fit ? `×${h.fit.multiplier.toFixed(2)}${h.fit.eta >= MAX_ETA ? " or more" : ""} (η = ${h.fit.eta.toFixed(2)})` : `Needs 5 fee or dispute events on 3 dates (${h.count} so far)`}>
        {h.fit && <>On this model, one fee event comes with {(h.fit.multiplier - 1).toFixed(2)} follow-on events on average; the effect halves in {Math.round(h.fit.halfLife)} days. It shows timing, not cause.</>}
      </Block>

      <Block title="Upper tail dependence (λU)" flag={t && t.top.gumbelLambdaU > 0.5 ? "Surge together" : undefined} value={t ? `${t.top.gumbelLambdaU.toFixed(2)} for ${t.top.a} and ${t.top.b}` : "Needs 8 bills where at least 2 of base, fees and tax vary"}>
        {t && <>When one is unusually high, roughly the chance the other is too, assuming a Gumbel copula (τ = {t.top.tau.toFixed(2)}; best fit here: {t.top.best.family}, upper {t.top.best.lambdaU.toFixed(2)}, lower {t.top.best.lambdaL.toFixed(2)}). {t.n} bills is a very small sample.{t.vine ? ` All three together (vine, rooted on ${t.vine.rootName}): when it is in its top 10%, both others are too about ${pct(t.vine.jointSurge)} of the time (1% if unrelated).` : ""}</>}
      </Block>

      <Block title="Particle-filter hidden creep rate" flag={p && p.last.jump > 0.5 ? "Likely price jump" : undefined} value={p ? `${pct(p.last.creep.mean, 2)} per bill (90% range ${pct(p.last.creep.lo, 2)} to ${pct(p.last.creep.hi, 2)})` : "Needs one priced line on 4 bills"}>
        {p && <>Line “{p.line}” over {p.n} bills: underlying price about {pct(p.last.rate.mean, 1)} of its early level; chance of a jump on this bill {pct(p.last.jump)}.</>}
      </Block>

      <Block title="Cheeger conductance h(G)" flag={g?.out && g.out.conductance < 0.1 ? "Tight cluster" : undefined} value={g?.out ? `h ≤ ${g.out.conductance.toFixed(2)} (bounds ${g.out.lower.toFixed(2)} to ${g.out.upper.toFixed(2)})` : "Needs 2 vendors that share line wording"}>
        {g?.out && <>Lower means a group of vendors is more cut off from the rest: {g.cluster.join(", ") || "line wordings only"}. {g.parts} separate group{g.parts === 1 ? "" : "s"} in {inv.currency}. Shared wording is common and is not a sign of collusion by itself.</>}
      </Block>

      <Block title="Stackelberg equilibrium demand (s*)" value={!game ? "Nothing in dispute" : !game.credible ? "No credible demand on these assumptions" : game.demandCents ? `${m(game.demandCents)} of ${formatMoney(game.claim, inv.currency)}` : "No settlement suits both sides"}>
        {game && <>
          <p>Evidence signal σ = {game.sigma.toFixed(2)}. {!game.credible ? "Contesting would cost more than it is likely to return." : <>Do not accept under {m(game.minCredibleCents)}. {game.disclose ? "Showing your evidence raises the demand" : "Showing your evidence adds nothing here"} (shown {m(game.disclosedCents)}, held back {m(game.withheldCents)}).{game.persuasion.sendProb < 1 ? ` The vendor would pay the full claim only at a ${pct(game.persuasion.threshold)} win chance; yours supports that case ${pct(game.persuasion.sendProb)} of the time.` : ""}</>}</p>
          <p className="mt-1">Assumptions, not measured. Change them to match your case:</p>
          <div className="mt-1 grid gap-2 sm:grid-cols-3">
            {field("vendor", `Vendor’s cost to contest (${inv.currency})`, centsToString(GAME.vendorCostCents))}
            {field("you", `Your cost to contest (${inv.currency})`, centsToString(GAME.userCostCents))}
            {field("win", "Win chance with full evidence (%)", String(Math.round(GAME.winIfFullEvidence * 100)))}
          </div>
        </>}
      </Block>
    </div>
  );
}

export function Frontier3Panel({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const [asked, setAsked] = useState(0);
  // Kept above the keyed disclosure: reopening it remounts Diagnostics, which would otherwise drop edits that could not be saved to storage.
  const [mine, setMine] = useState(readTyped);
  const wanted = useSearchParams().get("check") === "3"; // the palette link survives the page remounting
  const [initial] = useState(() => consumeFrontier3() || wanted);
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef(wanted);
  useEffect(() => { if (wanted && !seen.current) setAsked((n) => n + 1); seen.current = wanted; }, [wanted]);
  useEffect(() => {
    const on = () => { setAsked((n) => n + 1); };
    window.addEventListener(OPEN_FRONTIER3, on);
    return () => window.removeEventListener(OPEN_FRONTIER3, on);
  }, []);
  useEffect(() => { if (initial || asked) box.current?.scrollIntoView({ block: "start" }); }, [initial, asked]);
  return <div ref={box} className="scroll-mt-20"><Disclosure key={asked} defaultOpen={initial || asked > 0} title="Forensic: robust PCA, fee cascades, tails, dispute game" subtitle="Standout lines, fee chains, charges that arrive together, hidden price creep, dispute strategy" keepMounted className="ring-1 ring-border"><Diagnostics inv={inv} open={open} mine={mine} setMine={setMine} /></Disclosure></div>;
}
