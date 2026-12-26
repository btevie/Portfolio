"use client";
import { billSplit } from "@/quant/levels";
import { vendorSeries } from "@/quant/frontier";
import { formatMoney } from "@/lib/audit/money";
import { centsToString, toCents } from "@/lib/quant/extreme/core";
import { Card } from "@/components/ui";
import type { Invoice } from "@/lib/types";

/** The change since this vendor's previous bill, split into parts that add up exactly. */
export function WhyChanged({ inv, invoices }: { inv: Invoice; invoices: Invoice[] }) {
  const prev = vendorSeries(inv, invoices.filter((i) => !i.voided)).at(-2);
  const s = prev && billSplit(prev, inv);
  if (!prev || !s || s.deltaCents === 0) return null;
  const signed = (c: number) => formatMoney(centsToString(c), inv.currency, { signed: true });
  const parts = [
    { key: "rate", label: "Price per unit", cents: s.rateCents },
    { key: "usage", label: "How much you used", cents: s.usageCents },
    { key: "lines", label: "New or removed charges", cents: s.newLinesCents },
    { key: "tax", label: "Tax and surcharges", cents: s.taxSurchargeCents },
    { key: "other", label: "Discounts, rounding and sums that do not add up", cents: s.otherCents },
  ].filter((p) => p.cents !== 0);
  const max = Math.max(...parts.map((p) => Math.abs(p.cents)));
  return (
    <Card className="mb-4 p-4" data-testid="why-changed">
      <h3 className="text-sm font-semibold">Why it changed: <span className="num">{signed(s.deltaCents)}</span></h3>
      <p className="text-xs text-muted-foreground">Compared with {prev.number} ({formatMoney(centsToString(toCents(prev.total)), inv.currency)}). The parts add up to the difference.</p>
      <ul className="mt-3 space-y-2">{parts.map((p) => (
        <li key={p.key} className="text-sm">
          <div className="flex justify-between gap-3"><span className="min-w-0 break-words">{p.label}</span><span className="num shrink-0 font-medium">{signed(p.cents)}</span></div>
          <div aria-hidden className="mt-1 h-1.5 rounded-full bg-muted"><div className={`h-full rounded-full ${p.cents > 0 ? "bg-warn" : "bg-primary"}`} style={{ width: `${(Math.abs(p.cents) / max) * 100}%` }} /></div>
        </li>
      ))}</ul>
    </Card>
  );
}
