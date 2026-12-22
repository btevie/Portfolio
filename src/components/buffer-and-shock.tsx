"use client";
import { useState } from "react";
import { cashBuffer } from "@/lib/money/cash-buffer";
import { billRatios, fitTail, MIN_EXCEEDANCES } from "@/lib/quant/bill-shock";
import { formatMoney, isValidDecimal } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { ChartCard } from "@/components/charts/kpi-charts";
import { Field, fieldClass } from "@/components/ui";
import type { Currency, Invoice } from "@/lib/types";

const num = (v: string) => { const t = v.trim().replace(",", "."); return isValidDecimal(t) && Number(t) >= 0 ? t : "0"; };

export function BufferAndShock({ invoices, currency }: { invoices: Invoice[]; currency: Currency }) {
  const [delay, setDelay] = useState("3"), [fee, setFee] = useState("0"), [rate, setRate] = useState("2");
  const b = cashBuffer(invoices, currency, today(), { delayDays: Number(num(delay)), fee: num(fee), ratePct: num(rate) });
  const t = fitTail(billRatios(invoices, currency));
  const m = (v: string) => formatMoney(v, currency);
  const input = (id: string, label: string, value: string, set: (v: string) => void) => <Field label={label} htmlFor={id}><input id={id} inputMode="decimal" className={fieldClass} value={value} onChange={(e) => set(e.target.value)} /></Field>;
  return (
    <ChartCard title="Cash to keep ready" subtitle="From the bills saved here, last 12 months">
      {!b ? <p className="text-sm text-muted-foreground">No bills have fallen due in the last year.</p> : <>
        <p className="text-sm">Keep at least <strong className="num">{m(b.buffer)}</strong> in your current account. That is the most that fell due within {Math.max(1, Math.round(Number(num(delay))))} days (from {b.worstFrom}).</p>
        {b.topUp && <p className="mt-1 text-sm">When you move money from savings, move about <strong className="num">{m(b.topUp)}</strong> at a time.</p>}
        <p className="mt-1 text-xs text-muted-foreground">{b.bills} bills over about {b.months} months. Rent, card spending and anything not saved here are not counted, so a debit can still bounce.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">{input("buf-delay", "Days to move money back", delay, setDelay)}{input("buf-fee", `Fee per transfer (${currency})`, fee, setFee)}{input("buf-rate", "Savings interest (% a year)", rate, setRate)}</div>
      </>}
      <h3 className="mt-4 text-sm font-semibold">Chance of a bill shock</h3>
      <p className="text-sm text-muted-foreground">{t.fit ? `About ${(t.fit.above(1.5) * 100).toFixed(1)}% of bills are expected to come in over 1.5× that vendor's usual, and ${(t.fit.above(2) * 100).toFixed(1)}% over double. An estimate from ${t.fit.k} unusually high bills.` : `Not enough history yet: this needs ${MIN_EXCEEDANCES} unusually high bills, usually 40 or more bills in all (${t.n} usable now).`}</p>
    </ChartCard>
  );
}
