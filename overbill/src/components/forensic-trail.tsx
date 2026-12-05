import { forensicBadge, mathTrail, type BadgeTone } from "@/lib/forensic-badge";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/audit/money";
import type { AuditFinding } from "@/lib/types";

const TONE: Record<BadgeTone, string> = {
  ok: "bg-ok/10 text-ok ring-ok/25",
  info: "bg-primary/10 text-primary ring-primary/25",
  warn: "bg-warn/10 text-warn ring-warn/25",
  neutral: "bg-muted text-muted-foreground ring-border",
};

/** Says which technique caught a finding, so the user sees why Overbill flagged something a quick read would miss. */
export function ForensicPill({ f }: { f: AuditFinding }) {
  const b = forensicBadge(f);
  if (!b) return null;
  return <span title={b.hint} className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ring-1 ring-inset", TONE[b.tone])}>{b.label}</span>;
}

/** Two bars, "usual" against "this bill", with the change in percent. Text carries the same numbers for screen readers. */
export function MathTrailBar({ f, currency }: { f: AuditFinding; currency: string }) {
  const t = mathTrail(f);
  if (!t) return null;
  const max = Math.max(t.usual, t.billed) || 1;
  const m = (n: number) => formatMoney(n.toFixed(2), currency);
  const pct = t.pct === null ? "" : `${t.pct >= 0 ? "+" : ""}${t.pct.toFixed(1)}%`;
  const row = (label: string, value: number, bar: string) => (
    <div className="flex items-center gap-3">
      <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="h-2 flex-1 rounded-full bg-muted" aria-hidden><span className={cn("block h-2 rounded-full", bar)} style={{ width: `${Math.max(2, (value / max) * 100)}%` }} /></span>
      <span className="num w-24 shrink-0 text-right text-sm font-semibold">{m(value)}</span>
    </div>
  );
  return (
    <div className="space-y-1.5 rounded-md border border-line bg-raised px-3 py-2.5" role="group" aria-label={`${t.usualLabel} ${m(t.usual)}, ${t.billedLabel} ${m(t.billed)}${pct ? `, ${pct}` : ""}`}>
      {row(t.usualLabel, t.usual, "bg-muted-foreground/50")}
      {row(t.billedLabel, t.billed, t.billed > t.usual ? "bg-warn" : "bg-ok")}
      {pct && <p className={cn("num text-right text-xs font-semibold", t.billed > t.usual ? "text-warn" : "text-ok")}>{pct}</p>}
    </div>
  );
}
