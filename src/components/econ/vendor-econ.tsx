"use client";
import Link from "next/link";
import { useMemo } from "react";
import { formatMoney } from "@/lib/audit/money";
import { configFromSettings } from "@/lib/audit/engine";
import { useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { gasCompare } from "@/lib/econ/gas-benchmark";
import { hedonicRows, MIN_TRAIN } from "@/lib/econ/hedonic";
import { vendorTrust, WATCH_AT } from "@/lib/econ/trust";
import { isSimulated } from "@/lib/evidence";
import { Disclosure } from "@/components/ui";

const signed = (n: number) => `${n > 0 ? "+" : ""}${n}%`;

/** A vendor's error record, its implied unit prices and, for gas, the market comparison. */
export function VendorEcon({ vendorName, currency }: { vendorName: string; currency: string }) {
  const state = useAppState();
  const { trust, rows, gas } = useMemo(() => {
    const invoices = state.invoices.filter((i) => !i.isCredit && !i.voided && !isSimulated(i));
    const ctx = { today: today(), invoices, contractRates: state.contractRates, config: configFromSettings(state.settings) };
    return { trust: vendorTrust(vendorName, ctx), rows: hedonicRows(invoices, vendorName), gas: gasCompare(invoices, vendorName) };
  }, [state, vendorName]);
  const m = (v: number) => formatMoney(v.toFixed(2), currency);
  const out = rows.filter((r) => r.outside);
  const pct = Math.round(trust.pError * 100);
  return (
    <Disclosure className="mb-4" title="Error record and unit prices" subtitle={`${pct}% estimated chance of an error on a bill${out.length ? `, ${out.length} unusual price${out.length === 1 ? "" : "s"}` : ""}`}>
      <div className="space-y-4 px-5 py-4 text-sm" data-testid="vendor-econ">
        <div>
          <p className="font-medium">{trust.watch ? "On watch: price checks are stricter" : "Normal scrutiny"}</p>
          <p className="text-xs text-muted-foreground">{trust.flagged} of {trust.bills} bills had a clear error (sums, tax, duplicates or new fees). Every vendor starts at 5%; from {Math.round(WATCH_AT * 100)}% and four bills, price thresholds tighten by a quarter.</p>
        </div>
        <div>
          <p className="font-medium">Unit prices</p>
          {!rows.length ? <p className="text-xs text-muted-foreground">Needs at least {MIN_TRAIN + 1} bills for the same product before a price can be judged.</p>
            : !out.length ? <p className="text-xs text-muted-foreground">All {rows.length} priced lines sit inside the 95% range predicted from the other bills.</p>
            : <ul className="mt-1 space-y-1 text-xs">{out.map((r, n) => <li key={n}><Link href={`/invoices/${r.invoiceId}`} className="font-medium underline-offset-2 hover:underline">{r.number}</Link> {r.description}: {m(r.price)} is {r.outside} the expected {m(Math.max(0, r.lo))} to {m(r.hi)}{r.perUnit !== null && `, about ${m(r.perUnit)} per unit`}.</li>)}</ul>}
        </div>
        {gas && <div>
          <p className="font-medium">Gas price, {gas.from} to {gas.to}</p>
          <p className="text-xs text-muted-foreground">This vendor {signed(gas.vendorPct)} per unit. EU households {signed(gas.householdPct)}, EU wholesale {signed(gas.wholesalePct)}. These are EU averages, not your contract. <a href={gas.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">European Commission</a></p>
        </div>}
      </div>
    </Disclosure>
  );
}
