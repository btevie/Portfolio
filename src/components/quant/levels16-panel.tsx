"use client";
import { useMemo } from "react";
import { formatMoney } from "@/lib/audit/money";
import { resolveQuant } from "@/lib/audit/quant-config";
import { useAppState } from "@/lib/data/store";
import { fromMinor } from "@/lib/engine/minor";
import type { Invoice } from "@/lib/types";
import { Disclosure } from "@/components/ui";
import type { DigitScreen } from "@/quant/level18/digitForensics";
import { aliasRead, cadenceRead, digitRead } from "@/quant/levels16to18";
import { Block } from "./frontier-panel";

const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** One screen's numbers, always with the sample size and what that size can and cannot show. */
function screenLine(name: string, s: DigitScreen) {
  if (s.ks === null) return `${name}: not computed, ${s.n} amounts is too few (a verdict needs ${s.needed}).`;
  const stats = `K-S ${s.ks.toFixed(3)} (limit ${s.ksLimit!.toFixed(3)}), Kuiper ${s.kuiper!.toFixed(3)} (limit ${s.kuiperLimit!.toFixed(3)}), ${s.n} amounts, ${s.distinct} different`;
  return `${name}: ${stats}. ${s.status !== "testable" ? `Too small or too repetitive for a verdict (needs ${s.needed} amounts and enough different ones).` : s.flag ? "Further from the reference than chance usually gives." : "Within what chance gives."}`;
}

function Diagnostics({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const { c, a, d } = useMemo(() => ({
    c: cadenceRead(inv, state.invoices), a: aliasRead(inv, state.invoices, resolveQuant(state.settings.quant, { vendorId: inv.vendorId }).dupDays), d: digitRead(inv, state.invoices),
  }), [inv, state.invoices, state.settings.quant]);
  const money = (cents: number) => formatMoney(fromMinor(BigInt(cents), inv.currency), inv.currency);
  const label = (id: string) => { const i = state.invoices.find((x) => x.id === id); return i ? `${i.vendorName} ${i.number || i.date}` : id; };
  const cy = c.cycle;
  const cycleText = !cy ? `Not enough history: needs bills on 5 different dates (${c.n} bill${c.n === 1 ? "" : "s"} so far)`
    : cy.kind === "irregular" ? "No regular billing rhythm found"
      : cy.kind === "28-day" ? "Billed every 28 days: 13 charges a year, not 12" : `Billed ${cy.kind === "30-day" ? "every 30 days" : cy.kind}: about ${cy.perYear} a year`;
  const screens = [d.firstTwo, d.lastDigit, d.cents].filter((s): s is DigitScreen => !!s);
  const flagged = screens.some((s) => s.flag), judged = screens.some((s) => s.status === "testable");
  const extra = c.extras.filter((e) => e.id === inv.id || e.otherId === inv.id);
  return (
    <div className="divide-y divide-border tabular-nums" data-testid="levels16-panel">
      <p className="pb-3 text-xs text-muted-foreground">These are prompts to look, not proof of an error. They never create findings or change totals.</p>

      <Block title="Billing rhythm" flag={extra.length ? "Off-cycle charge" : cy?.kind === "28-day" ? "13 a year" : undefined} value={cycleText}>
        {extra.map((e) => <p key={`${e.id}-${e.otherId}`}>{label(e.id)} came {days(e.gapDays)} after {label(e.otherId)}{e.sameAmount ? " for the same amount. Check it is not billed twice." : ", well inside the usual cycle."}</p>)}
        {c.spikes && <p>A higher bill returns {c.spikes.every === "quarterly" ? "every quarter" : "every six months"} ({c.spikes.ids.length} so far, usual amount {money(c.spikes.usualCents)}).</p>}
        {cy && <p>Level 16: {pct(cy.fit)} of gaps fit.{c.peak ? ` Periodogram peak ${c.peak.periodDays.toFixed(1)} days (power ${c.peak.power.toFixed(2)} of 1).` : ""}{c.amountPeak ? ` Amounts repeat about every ${c.amountPeak.periodDays.toFixed(0)} days (Lomb–Scargle p = ${c.amountPeak.pValue.toFixed(3)}).` : " No repeating pattern found in the amounts."}</p>}
      </Block>

      <Block title="Other billing names and split charges" flag={a.duplicates.length || a.splits.length ? "Check these" : undefined}
        value={a.duplicates.length || a.splits.length ? `${a.duplicates.length} possible double charge${a.duplicates.length === 1 ? "" : "s"} under another name, ${a.splits.length} possible split charge${a.splits.length === 1 ? "" : "s"}` : "No double or split charge found for this bill"}>
        {a.duplicates.map((p) => <p key={`${p.a.id}-${p.b.id}`}>{label(p.a.id)} and {label(p.b.id)}: {p.exact ? "the same amount" : "nearly the same amount"} ({money(p.a.cents)} and {money(p.b.cents)}), {days(p.gapDays)} apart.</p>)}
        {a.splits.map((p) => <p key={`s${p.a.id}-${p.b.id}`}>{label(p.a.id)} ({money(p.a.cents)}) and {label(p.b.id)} ({money(p.b.cents)}) are {days(p.gapDays)} apart and add up to {money(p.sumCents)}; the usual charge is {money(p.usualCents)}.</p>)}
        <p>Level 17: {a.compared} bills in {inv.currency} compared by cleaned-up merchant name, date and amount.</p>
      </Block>

      <Block title="Amount digit patterns" flag={flagged ? "Unusual pattern" : undefined}
        value={flagged ? "Amounts cluster in an unusual way" : judged ? "Nothing unusual in the screens with enough data" : `Too few amounts to judge (${d.firstTwo.n} line amounts in ${inv.currency})`}>
        <p>{screenLine("First two digits (Benford)", d.firstTwo)}</p>
        {d.lastDigit && <p>{screenLine("Last cent digit", d.lastDigit)}</p>}
        {d.cents && <p>{screenLine("Cent endings 00–99", d.cents)}</p>}
        {d.roundShare !== null && <p>{pct(d.roundShare)} of amounts are whole units.</p>}
        <p>Level 18: all bills in {inv.currency}. Price lists (.00, .99) and repeat subscriptions are uneven for ordinary reasons.</p>
      </Block>
    </div>
  );
}

export function Levels16Panel({ inv }: { inv: Invoice }) {
  return <Disclosure title="Technical Proof / Quant Audit: Levels 16 to 18" subtitle="Billing rhythm, other billing names, split charges, digit patterns" className="ring-1 ring-border"><Diagnostics inv={inv} /></Disclosure>;
}
