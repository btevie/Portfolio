"use client";
import { useState } from "react";
import { capBreach } from "@/lib/audit/quant/score";
import { formatMoney, isValidDecimal } from "@/lib/audit/money";
import { Card, Field, fieldClass } from "@/components/ui";
import type { Invoice } from "@/lib/types";

export function CapCheck({ inv }: { inv: Invoice }) {
  const [cap, setCap] = useState(""), [paid, setPaid] = useState("");
  const ok = isValidDecimal(cap) && isValidDecimal(paid);
  const over = ok ? capBreach(inv.total, cap, paid) : null;
  return (
    <Card className="space-y-3 p-4">
      <h3 className="text-sm font-semibold">Deductible / out-of-pocket cap check</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Yearly cap (${inv.currency})`} htmlFor="cap"><input id="cap" inputMode="decimal" className={fieldClass} value={cap} onChange={(e) => setCap(e.target.value)} /></Field>
        <Field label="Already paid toward it" htmlFor="cap-paid"><input id="cap-paid" inputMode="decimal" className={fieldClass} value={paid} onChange={(e) => setPaid(e.target.value)} /></Field>
      </div>
      <p role="status" className="text-sm tabular-nums">{over === null ? "Enter both figures from your insurer. Not saved." : Number(over) > 0 ? `This bill goes ${formatMoney(over, inv.currency)} past your cap. Ask the provider and insurer.` : "Within your cap."}</p>
    </Card>
  );
}
