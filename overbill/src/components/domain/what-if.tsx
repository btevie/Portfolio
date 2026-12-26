"use client";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { auditOne, isOpen, invoiceExposure, today } from "@/lib/data/selectors";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { elasticity } from "@/lib/econ/elasticity";
import { normalizeVendor } from "@/lib/audit/normalize";
import { simulate, type LineTry, type SandboxEdits } from "@/lib/sim/what-if";
import type { Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

const MAX_ROWS = 40;

export function WhatIf({ inv }: { inv: Invoice }) {
  const [open, setOpen] = useState(false);
  return (
    <Disclosure className="mb-4" title="What-if sandbox" subtitle="Try other figures. Nothing is saved until you apply them.">
      {open ? <Sandbox inv={inv} /> : <Button onClick={() => setOpen(true)}>Open the sandbox</Button>}
    </Disclosure>
  );
}

function Sandbox({ inv }: { inv: Invoice }) {
  const { state, audits } = useAudited();
  const [edits, setEdits] = useState<SandboxEdits>({});
  const [message, setMessage] = useState("");
  const m = (v: string) => formatMoney(v, inv.currency);
  const c = (cents: number) => formatMoney((cents / 100).toFixed(2), inv.currency, { signed: true });
  const r = useMemo(() => simulate(inv, edits), [inv, edits]);
  const live = useMemo(() => {
    const read = (s: typeof state) => { const a = auditOne(s, inv.id, today()); const list = a?.findings.filter((f) => isOpen(s, f, audits)) ?? []; return { list, atStake: invoiceExposure(list, s.invoices.find((i) => i.id === inv.id)!.total).toFixed(2) }; };
    const before = read(state);
    const after = r.changes.length ? read({ ...state, invoices: state.invoices.map((i) => (i.id === inv.id ? r.invoice : i)) }) : before;
    const had = new Set(before.list.map((f) => f.id)), has = new Set(after.list.map((f) => f.id));
    return { before, after, cleared: before.list.filter((f) => !has.has(f.id)), added: after.list.filter((f) => !had.has(f.id)) };
  }, [state, audits, inv.id, r]);
  const setLine = (id: string, patch: LineTry) => { setMessage(""); setEdits((e) => ({ ...e, lines: { ...e.lines, [id]: { ...e.lines?.[id], ...patch } } })); };
  const drivers = useMemo(() => elasticity(inv, state.invoices.filter((i) => i.id !== inv.id && !i.isCredit && !i.voided && i.date < inv.date && normalizeVendor(i.vendorName) === normalizeVendor(inv.vendorName)).sort((a, b) => b.date.localeCompare(a.date))[0]), [inv, state.invoices]);
  const s = (v: string) => formatMoney(v, inv.currency, { signed: true });
  const input = (label: string, value: string, placeholder: string, onChange: (v: string) => void) => (
    <label className="min-w-0 text-xs text-muted-foreground">{label}<input inputMode="decimal" className={fieldClass} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value.replace(",", "."))} /></label>
  );
  return (
    <div className="space-y-4 text-sm tabular-nums">
      {drivers && <div className="rounded-xl bg-muted/60 p-4" data-testid="drivers">
        <p>1% more usage moves the charges by <strong>{drivers.usage.toFixed(2)}%</strong>; 1% higher fixed fees by <strong>{drivers.fixed.toFixed(2)}%</strong>.</p>
        {drivers.change && <p className="text-xs text-muted-foreground">Since the last bill, before tax: your usage {s(drivers.change.usage)}, unit prices {s(drivers.change.price)}, fixed fees {s(drivers.change.fixed)}, new or dropped lines {s(drivers.change.other)}.</p>}
      </div>}
      <ul className="space-y-3">{inv.lineItems.slice(0, MAX_ROWS).map((l, n) => {
        const t = edits.lines?.[l.id], impact = r.lines[n];
        return (
          <li key={l.id} className="rounded-xl border border-line p-3">
            <p className="font-medium break-words">{l.description}</p>
            <div className="mt-1 grid grid-cols-3 gap-2">
              {input("Quantity", t?.quantity ?? "", l.quantity, (v) => setLine(l.id, { quantity: v }))}
              {input("Unit price", t?.unitPrice ?? "", l.unitPrice, (v) => setLine(l.id, { unitPrice: v }))}
              {input("Price cap", t?.cap ?? "", "none", (v) => setLine(l.id, { cap: v }))}
            </div>
            {impact && <p className="mt-1 text-xs text-muted-foreground">Total moves {c(impact.deltaCents)}. One more unit adds {c(impact.perUnitCents)}; each extra cent of price adds {impact.perPriceCent} cents.</p>}
          </li>
        );
      })}</ul>
      {inv.lineItems.length > MAX_ROWS && <p className="text-xs text-muted-foreground">Showing the first {MAX_ROWS} lines.</p>}
      <div className="grid grid-cols-2 gap-2">
        {input("Tax rate % (all lines)", edits.taxRate ?? "", inv.taxRate ?? "as billed", (v) => { setMessage(""); setEdits((e) => ({ ...e, taxRate: v })); })}
        {input("Discount", edits.discounts ?? "", inv.discounts, (v) => { setMessage(""); setEdits((e) => ({ ...e, discounts: v })); })}
      </div>
      <div role="status" className="rounded-xl bg-muted/60 p-4">
        {r.error ? <p className="text-bad">{r.error}</p> : <>
          <p>Total <strong>{m(r.invoice.total)}</strong> ({c(r.deltaCents)}). Tax {m(r.invoice.taxAmount)}.</p>
          {(r.discountDeltaCents !== 0 || r.taxRateDeltaCents !== 0) && <p className="text-xs">Discount alone: {c(r.discountDeltaCents)}. Tax rate alone: {c(r.taxRateDeltaCents)}.</p>}
          <p>Possible overcharge: {m(live.before.atStake)} now, {m(live.after.atStake)} with these figures. Findings: {live.before.list.length} → {live.after.list.length}.</p>
          {live.cleared.length > 0 && <p className="text-ok">Would clear: {live.cleared.map((f) => f.title).join("; ")}</p>}
          {live.added.length > 0 && <p className="text-warn">Would raise: {live.added.map((f) => f.title).join("; ")}</p>}</>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={!!r.error || !r.changes.length} onClick={() => { const e = actions.applySandbox(inv.id, edits); if (e) setMessage(e); else { setEdits({}); setMessage("Applied. The original figures are kept, and you can undo."); } }}>Apply to ledger</Button>
        <Button onClick={() => { setEdits({}); setMessage(""); }}>Reset</Button>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
