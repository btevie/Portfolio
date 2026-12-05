"use client";
import { useState } from "react";
import { formatMoney, isValidDecimal } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { detectCadence, MONTHS } from "@/lib/insights/radar";
import { atTaxRate, deductibleMet, escalator } from "@/lib/insights/whatif";
import type { Invoice } from "@/lib/types";
import { Disclosure, Field, fieldClass } from "@/components/ui";

export function Scenarios({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const cadence = detectCadence(state.invoices.filter((i) => i.vendorId === inv.vendorId && !i.isCredit).map((i) => i.date));
  const [rate, setRate] = useState("9");
  const [co, setCo] = useState("0");
  const [pct, setPct] = useState("4");
  const [per, setPer] = useState(String(cadence ? 12 / MONTHS[cadence] : 12));
  const m = (v: string) => formatMoney(v, inv.currency);
  const ok = (v: string) => isValidDecimal(v) && Number(v) >= 0 && Number(v) <= 1000;
  const tax = ok(rate) ? atTaxRate(inv, rate) : null;
  const ded = ok(co) && Number(co) <= 100 ? deductibleMet(inv.total, co) : null;
  const esc = ok(pct) && ok(per) ? escalator(inv.total, Number(per), pct, 3) : null;
  const input = (id: string, label: string, v: string, set: (s: string) => void) => <Field label={label} htmlFor={id}><input id={id} inputMode="decimal" className={fieldClass} value={v} onChange={(e) => set(e.target.value.replace(",", "."))} /></Field>;
  return (
    <Disclosure className="mb-4" title="What if…" subtitle="Try scenarios. Nothing is saved.">
      <div className="grid gap-5 sm:grid-cols-3">
        <div>{input("wi-tax", "Tax rate was (%)", rate, setRate)}<p role="status" className="num mt-2 text-sm">{tax ? <>Total {m(tax.total)} ({formatMoney(tax.change, inv.currency, { signed: true })})</> : "Enter a number."}</p><p className="mt-1 text-xs text-muted-foreground">Arithmetic only: some services, including most medical care, are VAT-exempt.</p></div>
        <div>{input("wi-co", "Deductible met; my co-insurance (%)", co, setCo)}<p role="status" className="num mt-2 text-sm">{ded ? <>You would owe {m(ded.owed)}, {m(ded.saved)} less</> : "Enter 0–100."}</p><p className="mt-1 text-xs text-muted-foreground">Check your policy: not all charges count.</p></div>
        <div>{input("wi-esc", "Yearly price rise (%)", pct, setPct)}{input("wi-per", "Bills per year", per, setPer)}<p role="status" className="num mt-2 text-sm">{esc ? <>3 years: {m(esc.escalated)}, {m(esc.extra)} more than flat</> : "Enter numbers."}</p></div>
      </div>
    </Disclosure>
  );
}
