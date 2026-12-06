"use client";
import Link from "next/link";
import { useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { CURRENCIES } from "@/lib/currencies";
import { actions, useAppState } from "@/lib/data/store";
import { isSimulated } from "@/lib/evidence";
import { fxLedger, fxSpread, validateFxCharge } from "@/lib/fx-audit";
import type { FxCharge, Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

const LABEL = { ok: "No meaningful markup", markup: "Hidden conversion markup", dcc: "Likely dynamic currency conversion (DCC)" } as const;

export function FxAuditor({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const preferred = state.settings.currency;
  const f = inv.fxCharge;
  const [home, setHome] = useState(f?.home ?? inv.fx?.to ?? (preferred !== inv.currency ? preferred : ""));
  const [mid, setMid] = useState(f?.midRate ?? inv.fx?.rate ?? "");
  const [applied, setApplied] = useState(f?.appliedRate ?? "");
  const [charged, setCharged] = useState(f?.charged ?? "");
  const [date, setDate] = useState(f?.date ?? inv.fx?.date ?? inv.date);
  const [dcc, setDcc] = useState(f?.dcc ?? false);
  const [error, setError] = useState("");
  const r = f ? fxSpread(inv.total, f) : null;
  const key = `fx:${inv.id}`;
  const tracked = state.recovery.some((x) => x.findingId === key);
  const n = (v: string) => v.trim().replace(",", ".") || undefined;
  function save(e: React.FormEvent) {
    e.preventDefault();
    const next: FxCharge = { home, midRate: n(mid) ?? "", date, ...(n(applied) ? { appliedRate: n(applied) } : {}), ...(n(charged) ? { charged: n(charged) } : {}), ...(dcc ? { dcc } : {}) };
    const problem = validateFxCharge(inv, next);
    setError(problem ?? "");
    if (!problem) actions.setFxCharge(inv.id, next);
  }
  return (
    <Disclosure className="mb-4" title="FX spread and DCC check" subtitle={r ? `${LABEL[r.level]}: ${formatMoney(r.markup, r.home)} (${r.pct}%)` : "Compare the rate you got with mid-market"}>
      <form className="grid gap-2 text-sm sm:grid-cols-2" onSubmit={save}>
        <label className="grid gap-1">Home currency<select className={fieldClass} value={home} onChange={(e) => setHome(e.target.value)}><option value="">Choose</option>{CURRENCIES.filter((c) => c !== inv.currency).map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className="grid gap-1">Rate date<input type="date" className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="grid gap-1">Mid-market: 1 {inv.currency} equals<input inputMode="decimal" className={fieldClass} value={mid} onChange={(e) => setMid(e.target.value)} /></label>
        <label className="grid gap-1">Rate they applied<input inputMode="decimal" className={fieldClass} value={applied} onChange={(e) => setApplied(e.target.value)} /></label>
        <label className="grid gap-1">Or amount charged in home currency<input inputMode="decimal" className={fieldClass} value={charged} onChange={(e) => setCharged(e.target.value)} /></label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={dcc} onChange={(e) => setDcc(e.target.checked)} />The seller converted it for me</label>
        <div className="flex flex-wrap gap-2 sm:col-span-2"><Button type="submit">Check rate</Button>{f && <Button type="button" onClick={() => actions.setFxCharge(inv.id, null)}>Remove</Button>}
          {r && r.level !== "ok" && <Button type="button" disabled={tracked} onClick={() => actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, findingId: key, ...(r.home === inv.currency ? { invoiceId: inv.id } : {}), currency: r.home, amount: r.markup, title: `Conversion markup: ${inv.number}`, notes: `Charged ${r.home} ${r.charged}; at the mid-market rate I entered it would be ${r.home} ${r.fair} (${r.pct}% more).` })}>{tracked ? "Case open" : "Open a case"}</Button>}</div>
        {r && <p className="num sm:col-span-2">{inv.currency} {inv.total} → charged {formatMoney(r.charged, r.home)}, mid-market {formatMoney(r.fair, r.home)}</p>}
        <p className="text-xs text-muted-foreground sm:col-span-2">You supply the mid-market rate (a pinned rate is pre-filled). Nothing is fetched.</p>
        {error && <p role="alert" className="text-bad sm:col-span-2">{error}</p>}
      </form>
    </Disclosure>
  );
}

export function FxLedgerCard() {
  const state = useAppState();
  const home = state.settings.currency;
  const l = fxLedger(state.invoices.filter((i) => !isSimulated(i)), home);
  if (!l.native.some((n) => n.currency !== home)) return null;
  return (
    <Disclosure className="mt-4" title="Currencies" subtitle={`${formatMoney(l.home, home)} consolidated from ${l.converted} bill${l.converted === 1 ? "" : "s"}${l.flagged.length ? `, ${formatMoney(l.markup, home)} markup` : ""}`}>
      <ul className="num space-y-1 text-sm">{l.native.map((n) => <li key={n.currency}>{formatMoney(n.total, n.currency)} billed ({n.count})</li>)}</ul>
      {[["Markup flagged", l.flagged], ["No rate yet, not in the home total", l.missing]].map(([title, list]) => (list as Invoice[]).length > 0 && (
        <div key={title as string} className="mt-3 text-sm"><p className="font-medium">{title as string}</p><ul>{(list as Invoice[]).slice(0, 20).map((i) => <li key={i.id}><Link className="inline-block min-h-9 py-1.5 text-primary underline" href={`/invoices/${i.id}`}>{i.vendorName} {i.number}</Link></li>)}</ul></div>
      ))}
    </Disclosure>
  );
}
