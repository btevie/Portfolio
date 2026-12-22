"use client";
import { useState } from "react";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { caseFigures } from "@/lib/recovery";
import { evaluateSettlement, ROUTES } from "@/lib/sim/settlement";
import { counterOffer } from "@/lib/odds/counter-offer";
import type { RecoveryRecord } from "@/lib/types";
import { fieldClass } from "@/components/ui";

const cents = (v: string) => (isValidDecimal(v.trim()) && !v.trim().startsWith("-") ? D(v.trim()).times(100).round().toNumber() : 0);

/** Shown on an open case: is the vendor's offer worth more than pushing on? */
export function SettlementPanel({ r }: { r: RecoveryRecord }) {
  const lastOffer = [...(r.events ?? [])].reverse().find((e) => e.kind === "counter_offer")?.amount;
  const [offer, setOffer] = useState(lastOffer ?? r.confirmedAmount ?? "");
  const [hourly, setHourly] = useState("25");
  const [tax, setTax] = useState("0");
  const [chance, setChance] = useState({ notice: ROUTES.notice.winBps / 100, ombudsman: ROUTES.ombudsman.winBps / 100, chargeback: ROUTES.chargeback.winBps / 100 });
  const [fee, setFee] = useState("0");
  const [theirCost, setTheirCost] = useState("40");
  const claim = cents(caseFigures(r).claimed.toFixed(2));
  const result = offer.trim() ? evaluateSettlement({ claimCents: claim, offerCents: cents(offer), hourlyCents: cents(hourly), taxBps: Math.min(100, Number(tax) || 0) * 100 }, { notice: { winBps: chance.notice * 100 }, ombudsman: { winBps: chance.ombudsman * 100, feeCents: cents(fee) }, chargeback: { winBps: chance.chargeback * 100 } }) : null;
  const best = result?.routes.filter((x) => x.id !== "accept").sort((a, b) => b.netCents - a.netCents)[0];
  // Offers are before tax and route values after it, so the alternative is turned back into the offer that would be worth as much.
  const bps = Math.min(100, Number(tax) || 0) * 100;
  const nash = best ? counterOffer({ claimCents: claim, offerCents: cents(offer), batnaCents: bps < 10_000 ? Math.round((best.netCents * 10_000) / (10_000 - bps)) : 0, winBps: chance[best.id as keyof typeof chance] * 100, vendorCostCents: cents(theirCost) }) : null;
  const m = (c: number) => formatMoney((c / 100).toFixed(2), r.currency);
  const field = (label: string, value: string, onChange: (v: string) => void) => <label className="min-w-0 text-xs text-muted-foreground">{label}<input inputMode="decimal" className={fieldClass} value={value} onChange={(e) => onChange(e.target.value.replace(",", "."))} /></label>;
  return (
    <details className="rounded-xl border border-line bg-card px-3.5 py-2.5 text-sm tabular-nums" open={!!lastOffer}>
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Should I take the offer?</summary>
      <div className="grid grid-cols-3 gap-2">{field(`Offer (${r.currency})`, offer, setOffer)}{field("Your hour is worth", hourly, setHourly)}{field("Tax on refund %", tax, setTax)}</div>
      <div className="mt-2 grid grid-cols-2 gap-2">{field("Dispute body filing fee", fee, setFee)}{field("What a fight costs them", theirCost, setTheirCost)}</div>
      {result && <>
        {nash && <p role="status" className="mt-3 rounded-lg bg-muted p-3">{nash.verdict === "accept" ? <><strong>Take it.</strong> The offer is at or above the fair split of {m(nash.counterCents)}.</>
          : cents(offer) > nash.floorCents ? <><strong>You could ask for {m(nash.counterCents)}.</strong> Pushing on is worth less to you than their offer, so take the offer if they hold.</>
          : <><strong>Counter with {m(nash.counterCents)}.</strong> Pushing on is worth as much to you as an offer of {m(nash.floorCents)}, so this one is too low.</>}</p>}
        <ul className="mt-3 space-y-2">{result.routes.map((x) => (
          <li key={x.id} className="rounded-lg border border-line p-3">
            <p className="flex justify-between gap-2"><span className={x.id === result.best ? "font-semibold" : ""}>{x.label}{x.id === result.best ? " (best)" : ""}</span><span className="num shrink-0 font-semibold">{m(x.netCents)}</span></p>
            {x.id !== "accept" && <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span>About {x.days} days, effort {m(x.effortCents)}. {x.breakEvenBps === null ? "Cannot beat the offer." : `Beats the offer above ${Math.ceil(x.breakEvenBps / 100)}% chance.`}</span>
              <label className="flex items-center gap-1">Chance %<input inputMode="numeric" className={`${fieldClass} w-16`} value={chance[x.id]} onChange={(e) => setChance({ ...chance, [x.id]: Math.min(100, Math.max(0, Number(e.target.value.replace(/\D/g, "")) || 0)) })} /></label></div>}
          </li>
        ))}</ul>
        <p className="mt-2 text-xs text-muted-foreground">The chances, times and an 8% yearly cost of waiting are starting assumptions to change, not measured odds. If escalating fails the offer is assumed gone. Enter a tax rate only if you deducted the original cost.</p>
        {r.currency === "EUR" && <p className="mt-1 text-xs text-muted-foreground">Paid by SEPA direct debit? Your bank must refund an authorised debit if you ask within 8 weeks (not for business-to-business direct debits). It returns the whole payment, not just the disputed part, and you still owe what is really due.</p>}
      </>}
    </details>
  );
}
