"use client";
import { formatMoney } from "@/lib/audit/money";
import { relatedLines } from "@/lib/dispute-kit";
import { fmtDate } from "@/lib/format";
import type { AuditFinding, Invoice } from "@/lib/types";

export const SHOW_LINE = "overbill:show-line";

/** Where a finding comes from: the bill, its date, and the lines as they were read, with their recorded amounts. */
export function SourceLines({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  const m = (v: string) => formatMoney(v, inv.currency);
  const lines = relatedLines(inv, f);
  return (
    <div data-testid="source-lines">
      <h4 className="eyebrow">Source on this bill</h4>
      <p className="num mt-1">Invoice {inv.number}, dated {fmtDate(inv.date)}, total {m(inv.total)}</p>
      {lines.length === 0 ? <p className="mt-1 text-muted-foreground">This finding is not tied to a single line.</p> : (
        <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line">
          {lines.map((l) => (
            <li key={l.id}>
              <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(SHOW_LINE, { detail: l.id }))} className="flex min-h-11 w-full cursor-pointer flex-wrap items-center justify-between gap-x-3 rounded-lg px-3 py-2 text-left hover:bg-muted">
                <span className="min-w-0"><span className="block font-medium">{l.description}</span><span className="num block text-xs text-muted-foreground">Quantity {l.quantity}, unit price {m(l.unitPrice)}</span></span>
                <span className="num text-right"><span className="block font-semibold">{m(l.total)}</span><span className="block text-xs font-medium text-primary underline">Show line</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
