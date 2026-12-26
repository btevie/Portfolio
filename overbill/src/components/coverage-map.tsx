"use client";
import Link from "next/link";
import { AlertTriangle, Check, CircleDashed, Minus, Hourglass } from "lucide-react";
import { Card } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { useAnalysis } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CellState } from "@/lib/coverage-map";
import { vendorHref } from "@/lib/private-ref";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** State is never colour alone: each has its own mark and word. */
const CELL: Record<CellState, { Icon: typeof Check; cls: string; word: string }> = {
  settled: { Icon: Check, cls: "bg-ok-bg text-ok", word: "billed and settled" },
  partial: { Icon: CircleDashed, cls: "bg-warn-bg text-warn", word: "partly settled" },
  unsettled: { Icon: Hourglass, cls: "bg-muted text-foreground", word: "billed, not settled" },
  missing: { Icon: AlertTriangle, cls: "bg-bad-bg text-bad", word: "no bill found" },
  none: { Icon: Minus, cls: "text-subtle", word: "none expected" },
};
const CLIFF_WORD = { renewal: "Renewal", notice: "Notice deadline", promo: "Promo ends" } as const;

/** Which months each recurring vendor billed, how much of each was settled, and the renewal and promo dates coming up. */
export function CoverageMap() {
  const { analysis } = useAnalysis();
  const asOf = today();
  const rows = analysis.coverage(asOf, 12);
  const cliffs = analysis.cliffs(asOf);
  if (!rows.length && !cliffs.length) return null;
  const missing = rows.reduce((n, r) => n + r.missing.length, 0);
  const gapped = rows.filter((r) => Number(r.gap) > 0).length;
  return (
    <Card className="mt-4 p-4 sm:p-5" data-testid="coverage-map">
      <h2 className="font-heading text-base font-semibold tracking-tight">Billing coverage, last 12 months</h2>
      <p className="mt-0.5 text-sm text-muted-foreground" role="status">
        {missing === 0 && gapped === 0 ? "Every expected bill is here and settled." : `${missing} expected bill${missing === 1 ? "" : "s"} not found. ${gapped} vendor${gapped === 1 ? " has" : "s have"} billed more than was settled.`}
      </p>
      {cliffs.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Coming up">
          {cliffs.map((c, i) => <li key={`${c.kind}-${c.date}-${i}`}><Link href={c.href} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium ring-1", c.daysUntil <= 30 ? "bg-warn-bg text-warn ring-warn-line" : "bg-muted ring-border")}><b>{CLIFF_WORD[c.kind]}</b><span className="num">{fmtDate(c.date)} · {c.daysUntil === 0 ? "today" : `${c.daysUntil} d`}</span><span className="hidden text-muted-foreground sm:inline">{c.label}</span></Link></li>)}
        </ul>
      )}
      {rows.length > 0 && (
        <ul aria-label="What the symbols mean" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {Object.values(CELL).map(({ Icon, cls, word }) => <li key={word} className="inline-flex items-center gap-1.5"><span className={cn("grid size-5 place-items-center rounded", cls)}><Icon className="size-3" aria-hidden /></span>{word}</li>)}
        </ul>
      )}
      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-y-1 text-xs">
            <caption className="sr-only">Months billed and settled per vendor</caption>
            <thead><tr><th scope="col" className="sticky left-0 bg-card pr-3 text-left font-medium text-muted-foreground">Vendor</th>{rows[0].cells.map((c) => <th scope="col" key={c.month} className="px-0.5 text-center font-medium text-muted-foreground">{MONTHS[Number(c.month.slice(5, 7)) - 1]}</th>)}<th scope="col" className="pl-3 text-right font-medium text-muted-foreground">Unsettled</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.vendorId}>
                  <th scope="row" className="sticky left-0 max-w-40 truncate bg-card pr-3 text-left font-medium"><Link href={vendorHref(r.vendorId)} className="hover:underline">{r.vendorName}</Link></th>
                  {r.cells.map((c) => {
                    const { Icon, cls, word } = CELL[c.state];
                    const label = `${r.vendorName}, ${c.month}: ${word}${c.state === "none" ? "" : c.state === "missing" ? "" : `, billed ${formatMoney(c.billed, r.currency)}, settled ${formatMoney(c.settled, r.currency)}`}`;
                    const inner = <span title={label} role="img" aria-label={label} className={cn("grid h-8 min-w-8 place-items-center rounded-md", cls)}><Icon className="size-3.5" aria-hidden /></span>;
                    return <td key={c.month} className="px-0.5">{c.invoiceIds.length === 1 ? <Link href={`/invoices/${c.invoiceIds[0]}`} className="block outline-none focus-visible:ring-2 focus-visible:ring-ring">{inner}</Link> : inner}</td>;
                  })}
                  <td className="num pl-3 text-right font-semibold">{Number(r.gap) > 0 ? formatMoney(r.gap, r.currency) : <span className="font-normal text-muted-foreground">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Settled means marked paid or part-paid by you; it is not checked against a bank statement. Each row is one currency.</p>
    </Card>
  );
}
