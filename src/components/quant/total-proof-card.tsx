import { formatMoney } from "@/lib/audit/money";
import { totalProof } from "@/lib/engine/total-proof";
import type { Invoice } from "@/lib/types";

/** Shown only when the stated total differs from what the lines and rates give. */
export function TotalProofCard({ inv }: { inv: Invoice }) {
  const p = totalProof(inv);
  if (!p || !p.steps.length) return null;
  const m = (v: string, signed = false) => formatMoney(v, inv.currency, { signed });
  const row = (label: string, value: string) => <li key={label} className="flex justify-between gap-3"><span>{label}</span><span className="num shrink-0">{value}</span></li>;
  return (
    <section aria-label="Where the difference comes from" data-testid="total-proof" className="mb-4 rounded-xl bg-card p-4 text-sm ring-1 ring-border">
      <h2 className="mb-2 font-semibold">Where the difference comes from</h2>
      <ul className="space-y-1">
        {row(p.taxInclusive ? "Quantity × price, less discounts" : p.taxChecked ? "Quantity × price, less discounts, plus tax at the stated rates" : "Quantity × price, less discounts, plus tax as billed", m(p.expected))}
        {p.steps.map((s) => row(s.label, m(s.amount, true)))}
        <li className="flex justify-between gap-3 border-t border-line pt-1 font-semibold"><span>Total on the bill</span><span className="num shrink-0">{m(p.stated)}</span></li>
      </ul>
      {!p.taxChecked && !p.taxInclusive && <p className="mt-2 text-xs text-muted-foreground">Tax was not checked: a line has no rate.</p>}
    </section>
  );
}
