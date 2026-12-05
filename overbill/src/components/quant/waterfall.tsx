"use client";
import { motion } from "framer-motion";
import { waterfall } from "@/lib/audit/quant/cascade";
import { formatMoney } from "@/lib/audit/money";
import { Card } from "@/components/ui";
import type { Invoice } from "@/lib/types";

/** Expected → overcharges → cascading tax → billed. */
export function Waterfall({ inv, atRisk }: { inv: Invoice; atRisk: string }) {
  const w = waterfall(inv, atRisk), billed = Number(w.billed);
  if (!(Number(atRisk) > 0) || !(billed > 0)) return null;
  const parts = [
    { label: "Expected", value: w.expected, color: "bg-primary/50" },
    { label: "Overcharges", value: w.overcharge, color: "bg-bad" },
    { label: "Cascading tax", value: w.cascade, color: "bg-warn" },
  ];
  return (
    <Card className="mb-4 p-4">
      <div aria-hidden className="flex h-3 overflow-hidden rounded-full bg-muted">
        {parts.map((p) => <motion.div key={p.label} className={p.color} initial={{ width: 0 }} animate={{ width: `${(Number(p.value) / billed) * 100}%` }} />)}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[...parts, { label: "Billed", value: w.billed, color: "bg-foreground" }].map((p) => (
          <div key={p.label}><dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><span aria-hidden className={`size-2 rounded-full ${p.color}`} />{p.label}</dt><dd className="mt-0.5 text-sm font-semibold tabular-nums">{formatMoney(p.value, inv.currency)}</dd></div>
        ))}
      </dl>
    </Card>
  );
}
