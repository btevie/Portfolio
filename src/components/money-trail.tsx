"use client";
import Link from "next/link";
import { useMemo } from "react";
import { Card } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { allPositions, billPosition } from "@/lib/ledger/position";
import { lineageFor } from "@/lib/ledger/lineage";
import { useReconStore } from "@/lib/recon/store";
import type { AuditFinding, Invoice } from "@/lib/types";
import { vendorHref } from "@/lib/private-ref";

/** Shown only when something about this bill's payments, credits or copies does not add up. */
export function MoneyTrail({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const { statements } = useReconStore();
  const p = useMemo(() => (inv.isCredit ? null : billPosition(state, inv, statements)), [state, inv, statements]);
  if (!p?.conflicts.length) return null;
  const money = (v: string) => formatMoney(v, inv.currency);
  return (
    <Card className="rounded-xl p-4" data-testid="money-trail">
      <h2 className="font-heading text-sm font-semibold">Check before you pay or chase</h2>
      <ul className="mt-2 space-y-1.5 text-sm">{p.conflicts.map((c) => <li key={c.kind}>{c.text}</li>)}</ul>
      <p className="num mt-2 text-xs text-muted-foreground">Billed {money(p.billed)} · credited {money(p.credited)} · paid {money(p.paid)} · returned {money(p.returned)} · still due {money(p.outstanding)}</p>
    </Card>
  );
}

/** The records a finding was compared with, each one openable. */
export function FindingRecords({ inv, f }: { inv: Invoice; f: AuditFinding }) {
  const state = useAppState();
  const l = lineageFor(state, inv, f);
  const link = "font-medium text-primary hover:underline";
  return (
    <div>
      <h4 className="eyebrow">Records behind this</h4>
      <ul className="num mt-1.5 space-y-1 text-xs">
        {l.lines.slice(0, 5).map((x) => <li key={x.id}>Line “{x.description}”: {x.quantity} × {x.unitPrice} = {x.computed}, billed {x.stated}</li>)}
        {l.copies.map((c) => <li key={c.id}><Link className={link} href={`/invoices/${c.id}`}>Copy {c.number}, {c.date}</Link> {c.total}</li>)}
        {l.history.slice(-3).map((h) => <li key={h.id}><Link className={link} href={`/invoices/${h.id}`}>Earlier bill {h.number}, {h.date}</Link> {h.matchingLines.length ? `unit price ${h.matchingLines.map((x) => x.unitPrice).join(", ")}` : `total ${h.total}`}</li>)}
        {l.rules.rates.map((r) => <li key={r.id}><Link className={link} href={vendorHref(inv.vendorId)}>Agreed rate “{r.match}”</Link> {r.unitPrice} per {r.unit}{r.validFrom ? ` from ${r.validFrom}` : ""}{r.validTo ? ` to ${r.validTo}` : ""}</li>)}
        <li className="text-muted-foreground">{inv.currency}{l.tax.rate ? `, tax ${l.tax.rate}%` : ", no invoice tax rate stated"}{l.certainty.checkOriginal ? ". Read from a document: compare with the original." : ""}</li>
      </ul>
    </div>
  );
}

/** For the pay list: unpaid bills where paying the face total would be wrong. */
export function PayWarnings() {
  const state = useAppState();
  const { statements } = useReconStore();
  const rows = useMemo(() => allPositions(state, statements).flatMap((p) => p.conflicts.filter((c) => c.when === "before_payment").map((c) => ({ p, c }))), [state, statements]);
  if (!rows.length) return null;
  return (
    <Card className="mb-4 rounded-xl p-4" data-testid="pay-warnings">
      <h2 className="font-heading text-sm font-semibold">Check before paying</h2>
      <ul className="mt-2 space-y-1.5 text-sm">{rows.slice(0, 8).map(({ p, c }) => <li key={`${p.invoiceId}-${c.kind}`}><Link className="font-medium text-primary hover:underline" href={`/invoices/${p.invoiceId}`}>{state.invoices.find((i) => i.id === p.invoiceId)?.number}</Link> {c.text}</li>)}</ul>
      {rows.length > 8 && <p className="mt-1 text-xs text-muted-foreground">and {rows.length - 8} more</p>}
    </Card>
  );
}
