import { formatMoney } from "@/lib/audit/money";
import { explainGap } from "@/lib/engine/residuals";
import { totalProof } from "@/lib/engine/total-proof";
import type { AuditFinding, Invoice } from "@/lib/types";

/** Explains a sum or tax finding. Without one, a cent of per-line rounding is not presented as a difference. */
export function TotalProofCard({ inv, findings }: { inv: Invoice; findings: AuditFinding[] }) {
  const p = findings.some((f) => f.ruleId === "arithmetic" || f.ruleId === "tax") ? totalProof(inv) : null;
  if (!p || !p.steps.length) return null;
  const ex = explainGap(inv), KIND = { rounding: "rounding", method: "two valid methods", real: "needs checking" } as const;
  const m = (v: string, signed = false) => formatMoney(v, inv.currency, { signed });
  const row = (label: string, value: string) => <li key={label} className="flex justify-between gap-3"><span>{label}</span><span className="num shrink-0">{value}</span></li>;
  return (
    <section aria-label="Where the difference comes from" data-testid="total-proof" className="mb-4 rounded-xl bg-card p-4 text-sm ring-1 ring-border">
      <h2 className="mb-2 font-semibold">Where the difference comes from</h2>
      <ul className="space-y-1">
        {row(p.taxInclusive ? "Quantity × price, less discounts" : p.taxChecked ? "Quantity × price, less discounts, plus tax at the stated rates" : "Quantity × price, less discounts, plus tax as billed", m(p.expected))}
        {ex?.balanced ? ex.parts.filter((x) => x.cause !== "fx_spread").map((x) => <li key={x.cause} data-cause={x.cause} title={x.why} className="flex justify-between gap-3"><span>{x.why} <span className="text-xs text-muted-foreground">({KIND[x.kind]})</span></span><span className="num shrink-0">{m(x.amount, true)}</span></li>) : p.steps.map((s) => row(s.label, m(s.amount, true)))}
        <li className="flex justify-between gap-3 border-t border-line pt-1 font-semibold"><span>Total on the bill</span><span className="num shrink-0">{m(p.stated)}</span></li>
      </ul>
      {!p.taxChecked && !p.taxInclusive && <p className="mt-2 text-xs text-muted-foreground">Tax was not checked: a line has no rate.</p>}
    </section>
  );
}
