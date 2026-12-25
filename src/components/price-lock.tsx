"use client";
import Link from "next/link";
import { useState } from "react";
import { Lock } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import { lockableLines, lockedLineCount, lockMatch } from "@/lib/price-lock";
import { vendorHref } from "@/lib/private-ref";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Button } from "@/components/ui";

/** "These are the right prices": saved per supplier, so a later bill that charges more is caught. Never done without a tap. */
export function PriceLock({ inv, findings }: { inv: Invoice; findings: AuditFinding[] }) {
  const rates = useAppState().contractRates;
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState(0);
  const lines = lockableLines(inv, findings, rates);
  const checked = lockedLineCount(inv, rates);
  const chosen = lines.slice(0, 20).filter((l) => !off.has(l.id));
  if (!lines.length && !done && !checked) return null;
  const lock = () => {
    for (const l of chosen) actions.addContractRate({ vendorId: inv.vendorId, match: lockMatch(l.description), unitPrice: l.unitPrice, unit: "unit", currency: inv.currency, validFrom: inv.date, exact: true, note: `Locked from invoice ${inv.number}` });
    setDone(chosen.length);
  };
  return (
    <section aria-label="Price Lock" data-testid="price-lock" className="mb-4 rounded-xl border border-border bg-card p-5 text-sm">
      <h2 className="flex items-center gap-2 font-heading text-base font-semibold tracking-tight"><Lock className="size-4" aria-hidden />Price Lock</h2>
      {checked > 0 && <p className="mt-1 text-muted-foreground">{checked} line{checked === 1 ? " was" : "s were"} checked against prices you locked from {inv.vendorName}.</p>}
      {done > 0 && <p role="status" className="mt-1">Locked {done} price{done === 1 ? "" : "s"}. A later bill from {inv.vendorName} that charges more will be flagged. <Link href={vendorHref(inv.vendorId)} className="font-medium text-primary hover:underline">See or remove them</Link></p>}
      {lines.length > 0 && !done && <>
        <p className="mt-1 text-muted-foreground">Are these the right prices? Lock them and every later bill from {inv.vendorName} is checked against them.</p>
        <ul className="mt-2 divide-y divide-[var(--hairline)]">{lines.slice(0, 20).map((l) => (
          <li key={l.id}><label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="checkbox" checked={!off.has(l.id)} onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(l.id); else n.add(l.id); return n; })} />
            <span className="min-w-0 flex-1 break-words">{lockMatch(l.description)}</span><span className="num shrink-0 font-medium">{formatMoney(l.unitPrice, inv.currency)}</span>
          </label></li>
        ))}</ul>
        <Button variant="primary" className="mt-3 min-h-11" disabled={!chosen.length} onClick={lock}>Lock {chosen.length} price{chosen.length === 1 ? "" : "s"}</Button>
      </>}
    </section>
  );
}
