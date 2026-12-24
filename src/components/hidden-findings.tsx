"use client";
import Link from "next/link";
import { EyeOff } from "lucide-react";
import { Pill } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/audit/money";
import { REF_LABEL, REF_TITLE, type HiddenSummary, type RefKind, type Trap } from "@/lib/hidden-findings";
import type { Currency } from "@/lib/types";
import { findingHref } from "@/lib/private-ref";

/** The plain reason a line looks off, then what it was checked against. Words carry the meaning; colour only repeats it. */
export function CuePills({ trap, refs, className }: { trap?: Trap | null; refs: readonly RefKind[]; className?: string }) {
  if (!trap && !refs.length) return null;
  return (
    <span data-testid="cue-pills" className={cn("flex flex-wrap items-center gap-1", className)}>
      {trap && <Pill tone="warn" title={trap.reason} className="text-xs">{trap.label}</Pill>}
      {refs.map((r) => <Pill key={r} tone="info" title={REF_TITLE[r]} className="text-xs">{REF_LABEL[r]}</Pill>)}
    </span>
  );
}

/** "3 hidden findings" on a bill card or row. Folded to one line; opens to the few that matter most, each with its reason and what it was checked against. */
export function HiddenFindings({ invoiceId, summary, currency, className }: { invoiceId: string; summary: HiddenSummary | null; currency: Currency; className?: string }) {
  if (!summary) return null;
  const { count, amount, preview, more } = summary;
  const money = Number(amount) > 0 ? ` · ${formatMoney(amount, currency)}` : "";
  return (
    <details data-testid="hidden-findings" onClick={(e) => e.stopPropagation()} className={cn("group rounded-lg bg-warn-bg/50 text-xs ring-1 ring-warn-line", className)}>
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 px-2.5 py-1.5 font-medium text-warn outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <EyeOff className="size-3.5 shrink-0" aria-hidden />
        <span>{count} hidden finding{count === 1 ? "" : "s"}{money}</span>
        <span aria-hidden className="ml-auto text-muted-foreground group-open:rotate-180">▾</span>
      </summary>
      <ul className="space-y-2 border-t border-warn-line px-2.5 py-2">
        {preview.map((p) => (
          <li key={p.id} className="min-w-0">
            <Link href={findingHref(invoiceId, p.id)} className="flex items-baseline justify-between gap-3 text-foreground hover:underline">
              <span className="min-w-0 break-words font-medium">{p.title}</span>
              {Number(p.amountAtRisk) > 0 && <span className="num shrink-0 font-semibold">{formatMoney(p.amountAtRisk, currency)}</span>}
            </Link>
            <CuePills trap={p.trap} refs={p.refs} className="mt-1" />
          </li>
        ))}
        {more > 0 && <li><Link href={`/invoices/${invoiceId}`} className="font-medium text-primary hover:underline">{more} more on the bill</Link></li>}
      </ul>
    </details>
  );
}
