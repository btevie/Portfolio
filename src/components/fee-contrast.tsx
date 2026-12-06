import { keepAnchor, TYPICAL_CONTINGENCY_LABEL } from "@/lib/anchors";
import { formatMoney } from "@/lib/audit/money";
import type { Currency } from "@/lib/types";
import { cn } from "@/lib/cn";

/** Two labelled rows: what you keep with Overbill (0% fee) beside what a typical contingency firm would leave you. Display only. */
export function FeeContrast({ amount, currency, className }: { amount: string; currency: Currency; className?: string }) {
  const a = keepAnchor(amount);
  if (!a.keep.gt(0)) return null;
  return (
    <dl className={cn("space-y-0.5 text-xs", className)} data-testid="fee-contrast">
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted-foreground">You keep with Overbill (0% fee)</dt>
        <dd className="num font-semibold text-ok">{formatMoney(a.keep.toFixed(2), currency)}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted-foreground">Typical recovery firm ({TYPICAL_CONTINGENCY_LABEL} cut)</dt>
        <dd className="num text-muted-foreground">{formatMoney(a.keepWithFirm.toFixed(2), currency)}</dd>
      </div>
    </dl>
  );
}
