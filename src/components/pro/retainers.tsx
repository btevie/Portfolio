"use client";
import { fmtDate } from "@/lib/format";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { billOpen } from "@/lib/pro/drawdown";
import { retainerPosition } from "@/lib/pro/retainer";
import type { Retainer } from "@/lib/types";
import { Button, Card, Pill, SectionHeader, fieldClass } from "@/components/ui";

/** Prepaid retainers and deposits, drawn down across later bills in parts. */
export function RetainersPanel() {
  const state = useAppState();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ vendorId: "", currency: "", amount: "", receivedOn: today(), label: "", reference: "" });
  const [err, setErr] = useState("");
  const list = state.retainers ?? [];
  const vendor = state.vendors.find((v) => v.id === f.vendorId);
  const curs = [...new Set(state.invoices.filter((i) => i.vendorId === f.vendorId).map((i) => i.currency))];
  const cur = (curs.includes(f.currency as never) ? f.currency : curs[0]) ?? state.settings.currency;
  function add() {
    const r = actions.addRetainer({ vendorId: f.vendorId, currency: cur, amount: f.amount, receivedOn: f.receivedOn, label: f.label, reference: f.reference });
    if (!r.ok) return setErr(r.error);
    setErr(""); setOpen(false); setF({ ...f, currency: "", amount: "", label: "", reference: "" });
  }
  return (
    <Card data-testid="retainers">
      <SectionHeader title="Retainers and deposits" description="Money paid ahead to a vendor. Apply parts of it to later bills; what is left stays exact, and nothing can be applied twice." action={<Button size="sm" onClick={() => setOpen(!open)}>{open ? "Cancel" : "Add a retainer"}</Button>} />
      <div className="space-y-3 px-4 pb-4 sm:px-6">
        {open && <div className="grid gap-3 rounded-xl bg-muted/50 p-3 sm:grid-cols-2">
          <label className="text-xs">Vendor<select className={`${fieldClass} mt-1`} value={f.vendorId} onChange={(e) => setF({ ...f, vendorId: e.target.value, currency: "" })}><option value="">Choose…</option>{state.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
          {curs.length > 1 && <label className="text-xs">Currency<select className={`${fieldClass} mt-1`} value={cur} onChange={(e) => setF({ ...f, currency: e.target.value })}>{curs.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>}
          <label className="text-xs">Name<input className={`${fieldClass} mt-1`} value={f.label} maxLength={120} placeholder="Project retainer" onChange={(e) => setF({ ...f, label: e.target.value })} /></label>
          <label className="text-xs">Amount paid in ({cur})<input className={`${fieldClass} mt-1 num`} inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          <label className="text-xs">Paid on<input type="date" className={`${fieldClass} mt-1`} value={f.receivedOn} max={today()} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></label>
          <label className="text-xs sm:col-span-2">Reference (transfer or receipt number)<input className={`${fieldClass} mt-1`} value={f.reference} maxLength={200} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
          <div className="sm:col-span-2"><Button variant="primary" onClick={add} disabled={!f.vendorId || !vendor}>Save retainer</Button>{err && <p role="alert" className="mt-2 text-sm text-bad">{err}</p>}</div>
        </div>}
        {list.length === 0 && !open && <p className="text-sm text-muted-foreground">No retainers yet. Credit notes are tracked on each credit note&apos;s own page.</p>}
        {list.map((r) => <RetainerRow key={r.id} r={r} />)}
      </div>
    </Card>
  );
}

function RetainerRow({ r }: { r: Retainer }) {
  const state = useAppState();
  const pos = useMemo(() => retainerPosition(r, state.invoices), [r, state.invoices]);
  const vendor = state.vendors.find((v) => v.id === r.vendorId);
  const bills = state.invoices.filter((i) => !i.isCredit && i.vendorId === r.vendorId && i.currency === r.currency && Number(billOpen(state, i.id) ?? 0) > 0);
  const [a, setA] = useState({ invoiceId: "", amount: "", reference: "", date: today(), confirmed: false });
  const [err, setErr] = useState("");
  const m = (v: string) => formatMoney(v, r.currency);
  function apply() {
    const res = actions.applyRetainer(r.id, a);
    if (!res.ok) return setErr(res.error);
    setErr(""); setA({ ...a, amount: "", reference: "", confirmed: false });
  }
  return (
    <div className="rounded-xl border border-border/60 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-semibold">{r.label} <span className="font-normal text-muted-foreground">· {vendor?.name ?? "vendor"} · paid {fmtDate(r.receivedOn)}</span></p><p className="num text-xs text-muted-foreground">{m(pos.total)} in · {m(pos.applied)} applied{Number(pos.refunded) > 0 ? ` · ${m(pos.refunded)} paid back` : ""}</p></div><div className="text-right"><p className="num text-base font-semibold">{m(pos.remaining)}</p><Pill tone={pos.status === "used" ? "neutral" : "ok"}>{pos.status === "used" ? "used up" : pos.status === "partial" ? "partly used" : "unused"}</Pill></div></div>
      {pos.live.length > 0 && <ul className="mt-2 space-y-1 text-xs">{pos.live.map((e) => <li key={e.id} className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words">{e.text} <span className="text-muted-foreground">Ref {e.reference}</span></span>{e.kind === "applied" && <Button size="sm" onClick={() => { const why = window.prompt("Why are you reversing this?"); if (why) { const x = actions.reverseRetainerApplication(r.id, e.id, why); if (!x.ok) setErr(x.error); } }}>Reverse</Button>}</li>)}</ul>}
      {Number(pos.remaining) > 0 && <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-xs">Apply to bill<select className={`${fieldClass} mt-1 h-10`} value={a.invoiceId} onChange={(e) => setA({ ...a, invoiceId: e.target.value })}><option value="">Choose a bill…</option>{bills.map((i) => <option key={i.id} value={i.id}>{i.number} · {m(billOpen(state, i.id) ?? "0")} left</option>)}</select></label>
        <label className="text-xs">Amount ({r.currency})<input className={`${fieldClass} mt-1 h-10 num`} inputMode="decimal" value={a.amount} onChange={(e) => setA({ ...a, amount: e.target.value })} /></label>
        <label className="text-xs">Reference (statement or bill line)<input className={`${fieldClass} mt-1 h-10`} value={a.reference} maxLength={200} onChange={(e) => setA({ ...a, reference: e.target.value })} /></label>
        <label className="text-xs">Date it was applied<input type="date" className={`${fieldClass} mt-1 h-10`} value={a.date} max={today()} onChange={(e) => setA({ ...a, date: e.target.value })} /></label>
        <label className="flex items-start gap-2 text-xs sm:col-span-2"><input type="checkbox" className="mt-0.5" checked={a.confirmed} onChange={(e) => setA({ ...a, confirmed: e.target.checked })} />I checked this against the vendor&apos;s account or my statement.</label>
        <div className="sm:col-span-2"><Button variant="primary" size="sm" onClick={apply} disabled={!a.invoiceId}>Apply</Button></div>
      </div>}
      {err && <p role="alert" className="mt-2 text-sm text-bad">{err}</p>}
    </div>
  );
}
