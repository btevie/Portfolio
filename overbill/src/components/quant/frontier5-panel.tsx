"use client";
import { useMemo, useState } from "react";
import { Disclosure } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { invoiceExposure } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { centsToString, toCents } from "@/lib/quant/extreme/core";
import type { AuditFinding, Invoice } from "@/lib/types";
import { ASSUMED_HOUR_CENTS, proofFor, rankChannels, splitExact, statementDrift, verifyProof, type TariffProof } from "@/quant/frontier5";
import { Block } from "./frontier-panel";

const pct = (bps: number) => `${(bps / 100).toFixed(1)}%`;
const fieldClass = "mt-1 h-10 w-full rounded-xl border border-input bg-background px-3 text-sm";

function Diagnostics({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const state = useAppState();
  const [ratio, setRatio] = useState("1, 1");
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  const proof = useMemo(() => proofFor(inv, vendor), [inv, vendor]);
  const drift = useMemo(() => statementDrift(inv, state.invoices), [inv, state.invoices]);
  const records = state.recovery.filter((r) => r.invoiceId === inv.id && r.tariffProof);
  const m = (c: number) => formatMoney(centsToString(c), inv.currency);
  const record = state.recovery.find((r) => r.invoiceId === inv.id && r.status !== "dismissed" && r.status !== "recovered");
  const claim = toCents(record ? record.amount : invoiceExposure(open, inv.total).toFixed(2));
  const ranked = rankChannels(claim);
  const weights = ratio.split(",").map((w) => w.trim()).filter(Boolean).map((w) => (/^\d{1,6}$/.test(w) ? Number(w) : -1));
  const shares = weights.length <= 12 ? splitExact(toCents(inv.total), weights) : null;

  const verdict = (p: TariffProof) => {
    const what = p.scope === "bill" ? "total" : "lines your price rules cover (before tax)";
    if (p.status === "reachable") return `Yes: the ${what} matches your price rules to the cent.`;
    if (p.status === "within-rounding") return `Yes, within rounding: the ${what} is ${m(Math.abs(p.residualCents))} off.`;
    return `No: the ${what} is ${m(Math.abs(p.residualCents))} ${p.residualCents > 0 ? "above" : "below"} the nearest amount your price rules allow (${m(p.nearestCents)}).`;
  };
  const receipt = (p: TariffProof) => <p className="mt-1 break-all">Billed {m(p.inputs.billedCents)} · allowed {m(p.minCents)} to {m(p.maxCents)} · residual {p.residualCents} cents · SHA-256 <span className="num">{p.digest}</span></p>;
  const shift = drift?.shift, diff = drift?.diff;

  return (
    <div className="divide-y divide-border" data-testid="frontier5-panel">
      <p className="pb-3 text-xs text-muted-foreground">These checks never create findings or change totals.</p>

      <Block title="Can your price rules produce this total?" flag={proof?.status === "unreachable" ? "Not reachable" : undefined}
        value={proof ? verdict(proof) : "No price rules to test against. Add the vendor’s rates on the vendor page."}>
        {proof && <><p>Integer-constraint check of declared tiers, included units, tax bands and fee limits, using the quantities printed on the bill.</p>{receipt(proof)}</>}
        {records.map((r) => <div key={r.id} className="mt-2"><p className="text-foreground">Kept with the case “{r.title}”: {verdict(r.tariffProof!)} {verifyProof(r.tariffProof) ? "Receipt verified." : "Receipt does not verify."}</p>{verifyProof(r.tariffProof) && receipt(r.tariffProof)}</div>)}
      </Block>

      <Block title="Did the make-up of this bill change?" flag={shift?.silent ? "Silent shift" : diff?.renamed.length ? "Renamed lines" : undefined}
        value={!drift ? "Needs an earlier bill from this vendor" : !shift ? "Nothing to compare on one of the bills" : shift.shifted ? `Yes: ${shift.moves[0].category} went from ${pct(shift.moves[0].fromBps)} to ${pct(shift.moves[0].toBps)} of the bill, while the total moved ${pct(shift.totalChangeBps)}.` : "No: money is split much as on the previous bill."}>
        {shift && <p>Jensen–Shannon divergence {shift.jsd.toFixed(4)} bits across goods, fees, surcharges and tax (0 means identical shares).</p>}
        {diff && <>
          <p className="mt-1">Description-length score {diff.score.toFixed(2)} (0 means every line reads as before).</p>
          {diff.renamed.map((r, i) => <p key={i} className="mt-1 break-words">“{r.from}” now reads “{r.to}” for {m(r.cents)}{r.vaguer ? ", which says less than before" : ""}.</p>)}
          {diff.added.length > 0 && <p className="mt-1 break-words">New: {diff.added.join(", ")}.</p>}
          {diff.removed.length > 0 && <p className="mt-1 break-words">Gone: {diff.removed.join(", ")}.</p>}
        </>}
      </Block>

      <Block title="Where to take a dispute" value={!ranked.length ? "Nothing in dispute" : ranked[0].netCents > 0 ? `Start with ${ranked[0].label.toLowerCase()}: about ${m(ranked[0].netCents)} expected after your time and costs.` : "Not worth the time on these assumptions."}>
        {ranked.length > 0 && <>
          <ol className="list-decimal pl-5">{ranked.map((c) => <li key={c.id}>{c.label}: expected back {m(c.expectedCents)} − cost {m(c.frictionCents)} = {m(c.netCents)} ({pct(c.successBps)} chance of {pct(c.recoveryBps)} of {m(claim)}, {c.minutes} min)</li>)}</ol>
          <p className="mt-1">Assumed, not measured. Your time is counted at {m(ASSUMED_HOUR_CENTS)} an hour.</p>
        </>}
      </Block>

      <Block title="Split this total to the exact cent" value={shares ? shares.map(m).join(" · ") : "Enter up to 12 whole numbers, not all zero"}>
        <label className="block max-w-56">Shares, for example 2, 1, 1<input inputMode="numeric" className={fieldClass} value={ratio} onChange={(e) => setRatio(e.target.value)} /></label>
        <p className="mt-1">Largest-remainder split: the shares always add up to {m(toCents(inv.total))}.</p>
      </Block>
    </div>
  );
}

export function Frontier5Panel({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  return <Disclosure title="Price rules, make-up and dispute options" subtitle="Tariff receipt, composition drift, escalation value, fair split" className="ring-1 ring-border"><Diagnostics inv={inv} open={open} /></Disclosure>;
}
