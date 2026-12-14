"use client";
import Link from "next/link";
import { useMemo } from "react";
import { formatMoney } from "@/lib/audit/money";
import { diffHeadline, importDiff } from "@/lib/import-diff";
import type { AppState } from "@/lib/types";

/** "What changed" after an import: new bills, price hikes, payment holds and the money newly at stake. */
export function ImportDiffBanner({ before, after, currency }: { before: AppState; after: AppState; currency: string }) {
  const d = useMemo(() => importDiff(before, after), [before, after]);
  const head = diffHeadline(d);
  if (!head) return null;
  const m = (v: string, c = currency) => formatMoney(v, c);
  return (
    <section aria-label="What changed" role="status" className="rounded-xl border border-line bg-card p-4 text-sm">
      <p className="font-semibold">What changed: {head}</p>
      {!d.currencyMixed && D0(d.newSavings) && <p className="num mt-1">Newly uncovered: <strong>{m(d.newSavings)}</strong> across {d.newFindings} finding{d.newFindings === 1 ? "" : "s"}.</p>}
      {d.currencyMixed && <p className="mt-1">Findings in more than one currency; amounts are shown on each bill.</p>}
      <ul className="mt-2 space-y-1">
        {d.ibanHolds.map(({ invoice, finding }) => <li key={finding.id}><span className="font-medium text-bad">Hold payment:</span> {invoice.vendorName} {invoice.number}. {finding.title}. <Link className="text-primary hover:underline" href={`/invoices/${invoice.id}`}>Open</Link></li>)}
        {d.priceHikes.slice(0, 5).map(({ invoice, finding }) => <li key={finding.id}><span className="font-medium text-warn">Price hike:</span> {invoice.vendorName} {invoice.number}, {m(finding.amountAtRisk, invoice.currency)} at stake. <Link className="text-primary hover:underline" href={`/invoices/${invoice.id}`}>Open</Link></li>)}
        {d.added.slice(0, 5).map((i) => <li key={i.id} className="text-muted-foreground">New: {i.vendorName} {i.number}, {m(i.total, i.currency)}</li>)}
      </ul>
    </section>
  );
}
const D0 = (v: string) => Number(v) > 0;
