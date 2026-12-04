"use client";
import Link from "next/link";
import { formatMoney } from "@/lib/audit/money";
import { MIN_SHIFT_BILLS, stepShift } from "@/lib/audit/step-shift";
import { useAppState } from "@/lib/data/store";
import { fmtDate } from "@/lib/format";
import { MIN_PEERS, peerBenchmark } from "@/lib/quant/peers";
import { unitDrift } from "@/lib/quant/unit-drift";
import type { Currency } from "@/lib/types";
import { Disclosure, Pill } from "@/components/ui";

/** Deeper price diagnostics, closed by default. All of it is estimate, none of it adds to amounts at stake. */
export function VendorDiagnostics({ vendorId, vendorName, currency }: { vendorId: string; vendorName: string; currency: Currency }) {
  const state = useAppState();
  const shift = stepShift(state.invoices, vendorName, currency);
  const drift = unitDrift(state.invoices, vendorName, currency);
  const peers = peerBenchmark(state.invoices, state.vendors, vendorId, currency);
  const money = (v: number) => formatMoney(v.toFixed(2), currency);
  const rate = (v: number) => `${currency} ${v < 1 ? v.toPrecision(3) : v.toFixed(2)}`;
  const link = "font-medium text-primary hover:underline";
  return (
    <Disclosure title="Price diagnostics" subtitle="Step changes, price per unit and similar vendors. Estimates to ask about, not confirmed errors.">
      <div className="space-y-5 text-sm">
        <section>
          <h3 className="font-semibold">When the price level changed</h3>
          {!shift.enough ? <p className="mt-1 text-muted-foreground">Needs at least {MIN_SHIFT_BILLS} bills in {currency}; there are {shift.bills}.</p>
            : shift.shift ? <p className="mt-1">{shift.shift.kind === "permanent" ? "Lasting change" : "Recent change, too early to call lasting"} from <Link className={link} href={`/invoices/${shift.shift.invoiceId}`}>{shift.shift.number || "this bill"}</Link> ({fmtDate(shift.shift.date)}): {money(shift.shift.before)} → {money(shift.shift.after)} ({shift.shift.pct > 0 ? "+" : ""}{shift.shift.pct.toFixed(1)}%, {shift.shift.billsAfter} bills since).</p>
              : <p className="mt-1 text-muted-foreground">No lasting step found.</p>}
          {shift.spikes.map((s) => <p key={s.invoiceId} className="mt-1 text-muted-foreground">Temporary: <Link className={link} href={`/invoices/${s.invoiceId}`}>{s.number || "a bill"}</Link> ({fmtDate(s.date)}) was {money(s.amount)}, then the price came back.</p>)}
        </section>
        <section>
          <h3 className="font-semibold">Price per unit</h3>
          {drift.length === 0 ? <p className="mt-1 text-muted-foreground">No line has risen 5% or more per unit.</p> : (
            <ul className="mt-1 space-y-2">{drift.map((d) => <li key={`${d.label}-${d.unit}`}>{d.kind === "shrink" && <Pill tone="warn" className="mr-2">Fewer units, similar price</Pill>}<strong className="font-medium">{d.label}</strong>: {rate(d.from.rate)} → {rate(d.to.rate)} per {d.unit} (+{d.ratePct.toFixed(1)}%), {d.from.units} → {d.to.units} {d.unit}, <Link className={link} href={`/invoices/${d.to.invoiceId}`}>{d.to.number || "latest bill"}</Link></li>)}</ul>
          )}
        </section>
        <section>
          <h3 className="font-semibold">Similar vendors</h3>
          {!peers.enough ? <p className="mt-1 text-muted-foreground">Not enough data: needs {MIN_PEERS} other vendors in the same category and currency with comparable figures.</p> : (
            <ul className="mt-1 space-y-1">{peers.rows.map((r) => { const f = (v: number) => r.format === "pct" ? `${v.toFixed(1)}%` : rate(v); return <li key={r.metric}>{r.high && <Pill tone="warn" className="mr-2">Higher</Pill>}{r.metric}: {f(r.yours)} vs a median of {f(r.peerMedian)} across {r.peers} vendors</li>; })}</ul>
          )}
        </section>
      </div>
    </Disclosure>
  );
}
