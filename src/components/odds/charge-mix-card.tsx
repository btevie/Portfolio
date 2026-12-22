"use client";
import Link from "next/link";
import { chargeMix } from "@/lib/odds/charge-mix";
import { Card, SectionHeader } from "@/components/ui";
import type { Invoice } from "@/lib/types";

/** Shows only when the latest bill is split up or mixed differently enough to be worth a look. */
export function ChargeMixCard({ invoices }: { invoices: Invoice[] }) {
  const m = chargeMix(invoices);
  if (!m || (!m.splitUp && !m.moved)) return null;
  return (
    <Card className="mb-4">
      <SectionHeader title={m.splitUp ? "This bill is split into more small charges" : "The mix of charges has shifted"} description={`Latest bill against the ${m.bills} before it. A change in mix is not an error.`} />
      <div className="space-y-2 px-5 py-4 text-sm">
        {m.splitUp && <p>{m.linesNow} different charges, usually {Math.round(m.linesUsual)}.</p>}
        {m.shifts.length > 0 && <ul className="space-y-1">{m.shifts.map((s) => (
          <li key={s.label} className="flex justify-between gap-3"><span className="min-w-0 break-words">{s.label}</span><span className="num shrink-0 text-muted-foreground">{s.before}% → <strong className="text-foreground">{s.now}%</strong> of the bill</span></li>
        ))}</ul>}
        <p className="num text-xs text-muted-foreground">Line-item entropy {m.bitsNow.toFixed(2)} bits (usually {m.bitsUsual.toFixed(2)}), KL drift {m.drift.toFixed(2)} bits.</p>
        <Link href={`/invoices/${m.invoiceId}`} className="inline-block min-h-9 font-medium text-primary hover:underline">Open the latest bill</Link>
      </div>
    </Card>
  );
}
