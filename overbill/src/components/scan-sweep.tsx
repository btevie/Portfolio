"use client";
import { AlertTriangle, Check } from "lucide-react";
import { deltaLabel, scanRows } from "@/lib/engagement";
import type { AuditFinding, Invoice } from "@/lib/types";
import { cn } from "@/lib/cn";

const SWEEP_MS = 180, MAX_ROWS = 8;

/** One quick pass down the lines: untouched lines settle green, flagged ones snap in with the exact gap. CSS only, so reduced motion shows the end state. */
export function ScanSweep({ inv, findings, collapsible = false }: { inv: Invoice; findings: AuditFinding[]; /** Folded to one line ("2 clear, 1 flagged") until asked for. */ collapsible?: boolean }) {
  const { lines, whole } = scanRows(inv, findings);
  const flagged = lines.filter((r) => r.hits.length), clean = lines.filter((r) => !r.hits.length);
  const keep = new Set([...flagged, ...clean.slice(0, Math.max(0, MAX_ROWS - flagged.length))]);
  const shown = lines.filter((r) => keep.has(r));
  const rows = [
    ...shown.map((r) => ({ key: r.line.id, name: r.line.description, hits: r.hits })),
    ...whole.map((f) => ({ key: f.id, name: "Whole bill", hits: [f] })),
  ];
  if (!rows.length) return null;
  const nFlag = rows.filter((r) => r.hits.length).length, nClear = rows.length - nFlag;
  const body = (<>
      <span aria-hidden className="sweep-beam" />
      <ul className="divide-y divide-line">
        {rows.map((r, n) => (
          <li key={r.key} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-sm", r.hits.length ? "sweep-flag bg-warn-bg/60" : "sweep-ok")} style={{ animationDelay: `${Math.round((n / rows.length) * SWEEP_MS)}ms` }}>
            {r.hits.length ? <AlertTriangle className="size-4 shrink-0 text-warn" aria-hidden /> : <Check className="size-4 shrink-0 text-ok" aria-hidden />}
            <span className="min-w-0 flex-1 truncate">{r.name}<span className="sr-only">{r.hits.length ? " (flagged)" : " (nothing flagged)"}</span></span>
            {r.hits.map((f) => <span key={f.id} className="num rounded-full bg-card px-2 py-0.5 text-xs font-semibold text-warn ring-1 ring-warn-line">{deltaLabel(f, inv.currency)}</span>)}
          </li>
        ))}
      </ul>
      {lines.length > shown.length && <p className="px-5 py-2.5 text-xs text-muted-foreground">{lines.length - shown.length} more lines with nothing flagged.</p>}
  </>);
  if (!collapsible) return <section aria-label="Line check" data-testid="scan-sweep" className="relative mb-3 w-full overflow-hidden rounded-xl bg-card">{body}</section>;
  return (
    <details data-testid="scan-sweep" className="relative mb-3 w-full overflow-hidden rounded-xl bg-card">
      <summary data-haptic="medium" className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <span>Line check</span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground"><span>{nClear} clear</span>{nFlag > 0 && <span className="font-semibold text-warn">{nFlag} flagged</span>}</span>
      </summary>
      <div className="relative border-t border-line">{body}</div>
    </details>
  );
}
