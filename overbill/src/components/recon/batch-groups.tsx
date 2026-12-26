"use client";
import { vendorCurrencies, vendorCurrency } from "@/lib/recon/reconcile";
import { useMemo, useState } from "react";
import { FlaskConical, Trash2 } from "lucide-react";
import { Button, Card, Field, fieldClass, Pill, SectionHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { fmtDate } from "@/lib/format";
import { fromCents } from "@/lib/recon";
import { billCents, rowCents, type GroupProposal } from "@/lib/recon/grouping";
import { realBills } from "@/lib/parity/bills";
import { hasReconSample, loadReconSample, removeReconSample } from "@/lib/recon/sample-actions";
import { reconActions } from "@/lib/recon/store";
import type { Currency } from "@/lib/types";
import { useRecon } from "./use-recon";

const m = (v: string, c: string) => formatMoney(v, c as Currency);
const BASIS: Record<GroupProposal["basis"], string> = { reference: "The row's reference lists these bill numbers.", amount: "The row equals the total of these bills.", rows: "These rows add up to this bill." };

/** Proposed, confirmed and hand-made groups of statement rows and bills. Nothing here changes a finding until you confirm it. */
export function BatchGroups() {
  const { store, state, proposals } = useRecon();
  const stOf = (id: string) => store.statements.find((s) => s.id === id);
  const bills = (ids: string[]) => ids.map((id) => state.invoices.find((i) => i.id === id)).filter((i): i is NonNullable<typeof i> => !!i);
  return (
    <Card>
      <SectionHeader title="Batches and split payments" description="One bill paid in several statement rows, or one settlement row covering several bills. Overbill suggests a match from the references and exact amounts. It counts only after you confirm it, and you can always build the group yourself." />
      <ul className="divide-y divide-line px-4 sm:px-6" data-testid="group-proposals">
        {proposals.length === 0 && <li className="py-4 text-sm text-muted-foreground">No batch or split matches to suggest. Rows that name one bill, or match one by amount and date, need no group.</li>}
        {proposals.map((p) => {
          const st = stOf(p.statementId);
          if (!st) return null; // its statement was removed while the check was still running
          const rows = st.lines.filter((l) => p.lineIds.includes(l.id)), bs = bills(p.invoiceIds), gap = p.rowCents - p.invoiceCents;
          return (
            <li key={p.id} className="space-y-2 py-3 text-sm" data-testid="group-proposal" data-basis={p.basis}>
              <div className="flex flex-wrap items-center gap-2"><Pill tone="info">Suggested</Pill><Pill>{p.basis === "rows" ? "Several rows, one bill" : "One row, several bills"}</Pill>{p.ambiguous && <Pill tone="warn">Another grouping fits too</Pill>}<span className="text-muted-foreground">{st.label}</span></div>
              <p className="text-muted-foreground">{BASIS[p.basis]}{p.missingRefs.length ? ` No saved bill for ${p.missingRefs.join(", ")}.` : ""}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><p className="text-xs font-semibold text-muted-foreground">Statement rows</p><ul>{rows.map((l) => <li key={l.id} className="flex justify-between gap-2"><span>{fmtDate(l.date)} · {l.ref || l.description}</span><span className="num">{m(l.amount, st.currency)}</span></li>)}</ul><p className="num mt-1 flex justify-between font-semibold"><span>Together</span><span>{m(fromCents(p.rowCents), st.currency)}</span></p></div>
                <div><p className="text-xs font-semibold text-muted-foreground">Bills</p><ul>{bs.map((b) => <li key={b.id} className="flex justify-between gap-2"><span>{b.number}</span><span className="num">{m(b.total, b.currency)}</span></li>)}</ul><p className="num mt-1 flex justify-between font-semibold"><span>Together</span><span>{m(fromCents(p.invoiceCents), st.currency)}</span></p></div>
              </div>
              {gap !== 0 && <p className="text-warn">The rows are {m(fromCents(Math.abs(gap)), st.currency)} {gap > 0 ? "more" : "less"} than the bills. Confirming shows that gap as a finding.</p>}
              <div className="flex flex-wrap gap-2"><Button size="sm" variant="primary" onClick={() => reconActions.addLink({ statementId: p.statementId, lineIds: p.lineIds, invoiceIds: p.invoiceIds, manual: false })}>Confirm this group</Button><Button size="sm" onClick={() => reconActions.rejectGroup(p.id)}>Not a group</Button></div>
            </li>);
        })}
      </ul>
      {store.rejected.length > 0 && <div className="border-t border-border/50 px-4 py-2 sm:px-6"><button type="button" className="min-h-9 cursor-pointer text-sm text-muted-foreground" onClick={() => store.rejected.forEach(reconActions.restoreGroup)}>Bring back {store.rejected.length} hidden suggestion{store.rejected.length === 1 ? "" : "s"}</button></div>}
      <div className="border-t border-border/50 px-4 py-3 sm:px-6">
        <p className="text-sm font-semibold">Confirmed groups</p>
        <ul className="divide-y divide-line" data-testid="group-links">
          {store.links.length === 0 && <li className="py-2 text-sm text-muted-foreground">None yet.</li>}
          {store.links.map((l) => { const st = stOf(l.statementId); if (!st) return null; const rows = st.lines.filter((x) => l.lineIds.includes(x.id)), bs = bills(l.invoiceIds);
            return <li key={l.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{rows.length} row{rows.length === 1 ? "" : "s"} <span className="num">{m(fromCents(rowCents(rows)), st.currency)}</span> ↔ {bs.map((b) => b.number).join(", ")} <span className="num">{m(fromCents(billCents(bs)), st.currency)}</span>{l.manual ? " · by hand" : ""}</span>
              <button type="button" aria-label="Remove group" className="grid size-9 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted" onClick={() => reconActions.removeLink(l.id)}><Trash2 className="size-4" aria-hidden /></button></li>; })}
        </ul>
      </div>
      <ManualGroup />
    </Card>
  );
}

function ManualGroup() {
  const { store, state } = useRecon();
  const [sid, setSid] = useState(""), [rows, setRows] = useState<string[]>([]), [ids, setIds] = useState<string[]>([]), [msg, setMsg] = useState("");
  const st = store.statements.find((s) => s.id === sid);
  const taken = useMemo(() => new Set(store.links.flatMap((l) => l.lineIds)), [store.links]);
  const pool = st ? realBills(state.invoices).filter((i) => i.vendorId === st.vendorId && i.currency === st.currency) : [];
  const picked = st ? st.lines.filter((l) => rows.includes(l.id)) : [], pickedBills = pool.filter((i) => ids.includes(i.id));
  const flip = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!st) return setMsg("Pick a statement."); if (!picked.length) return setMsg("Tick at least one statement row."); if (!pickedBills.length) return setMsg("Tick at least one bill.");
    if (picked.length > 1 && pickedBills.length > 1) return setMsg("Group several rows with one bill, or one row with several bills. Not several of each.");
    reconActions.addLink({ statementId: st.id, lineIds: picked.map((l) => l.id), invoiceIds: pickedBills.map((i) => i.id), manual: true });
    setRows([]); setIds([]); setMsg("Group saved. The difference, if any, shows in Findings.");
  }
  if (!store.statements.length) return <p className="border-t border-border/50 px-4 py-3 text-sm text-muted-foreground sm:px-6">Save a statement to build a group by hand.</p>;
  return (
    <form onSubmit={save} noValidate className="grid gap-4 border-t border-border/50 p-4 sm:grid-cols-2 sm:p-6" data-testid="manual-group">
      <div className="sm:col-span-2"><Field label="Group by hand: statement" htmlFor="gr-s"><select id="gr-s" className={fieldClass} value={sid} onChange={(e) => { setSid(e.target.value); setRows([]); setIds([]); }}><option value="">Pick a statement</option>{store.statements.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></Field></div>
      {st && <>
        <fieldset><legend className="text-sm font-medium">Statement rows</legend>{st.lines.filter((l) => !taken.has(l.id) || rows.includes(l.id)).map((l) => <label key={l.id} className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={rows.includes(l.id)} onChange={() => flip(rows, setRows, l.id)} />{fmtDate(l.date)} · {l.ref || l.description} <span className="num ml-auto">{l.kind === "charge" ? "" : "-"}{m(l.amount, st.currency)}</span></label>)}
          <p className="num mt-1 text-sm font-semibold">Rows: {m(fromCents(rowCents(picked)), st.currency)}</p></fieldset>
        <fieldset><legend className="text-sm font-medium">Bills</legend>{pool.map((i) => <label key={i.id} className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={ids.includes(i.id)} onChange={() => flip(ids, setIds, i.id)} />{i.number} · {fmtDate(i.date)} <span className="num ml-auto">{m(i.total, i.currency)}</span></label>)}
          <p className="num mt-1 text-sm font-semibold">Bills: {m(fromCents(billCents(pickedBills)), st.currency)}</p></fieldset>
      </>}
      <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" variant="primary">Save group</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
    </form>
  );
}

const AMT = /^\d{1,9}(\.\d{1,6})?$/;
/** Vendor rates with a start and an end day. A bill is compared with the rate in force on its date. */
export function RateSchedule() {
  const { store, state, scheduleIssues } = useRecon();
  const [v, setV] = useState({ vendorId: "", label: "", match: "", price: "", unit: "", from: "", to: "" }), [msg, setMsg] = useState("");
  const [picked, setPicked] = useState("");
  const all = vendorCurrencies(state.invoices, v.vendorId), currency = all.find((c) => c === picked) ?? vendorCurrency(state.invoices, v.vendorId, state.settings.currency);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  function add(e: React.FormEvent) {
    e.preventDefault(); const price = v.price.replace(",", ".");
    if (!v.vendorId) return setMsg("Pick the vendor."); if (!v.match.trim()) return setMsg("Enter the word the bill line uses."); if (!AMT.test(price) || Number(price) <= 0) return setMsg("Enter the unit price, such as 120.00.");
    if (v.from && v.to && v.to < v.from) return setMsg("The end day is before the start day.");
    reconActions.addRate({ vendorId: v.vendorId, label: v.label.trim(), match: v.match.trim(), unitPrice: price, currency, ...(v.unit.trim() ? { unit: v.unit.trim() } : {}), ...(v.from ? { effectiveFrom: v.from } : {}), ...(v.to ? { effectiveTo: v.to } : {}) });
    setV({ ...v, label: "", match: "", price: "", unit: "", from: "", to: "" }); setMsg("Rate saved.");
  }
  const rules = [...store.rates].sort((a, b) => a.vendorId.localeCompare(b.vendorId) || a.match.localeCompare(b.match) || (a.effectiveFrom ?? "").localeCompare(b.effectiveFrom ?? ""));
  return (
    <Card>
      <SectionHeader title="Rates by date" description="A vendor's price can change on a set day. Give each rate a start and end day and every bill is checked against the rate in force on its date, so a rise that was agreed is never flagged and an old rate billed after a cut is." />
      <ul className="divide-y divide-line px-4 sm:px-6" data-testid="rate-rules">
        {rules.length === 0 && <li className="py-4 text-sm text-muted-foreground">No dated rates yet.</li>}
        {rules.map((r) => <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span><strong>{state.vendors.find((x) => x.id === r.vendorId)?.name ?? "Vendor"}</strong> · {r.label || r.match} · <span className="num">{m(r.unitPrice, r.currency)}</span>{r.unit ? ` per ${r.unit}` : ""} · {r.effectiveFrom ? fmtDate(r.effectiveFrom) : "always"} to {r.effectiveTo ? fmtDate(r.effectiveTo) : "now"}</span>
          <button type="button" aria-label="Remove rate" className="grid size-9 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted" onClick={() => reconActions.removeRate(r.id)}><Trash2 className="size-4" aria-hidden /></button></li>)}
      </ul>
      {scheduleIssues.length > 0 && <ul className="space-y-1 border-t border-border/50 px-4 py-3 text-sm text-warn sm:px-6" data-testid="rate-issues">{scheduleIssues.map((i) => <li key={`${i.a}-${i.b}`}>{i.text}</li>)}</ul>}
      <form onSubmit={add} noValidate className="grid gap-4 border-t border-border/50 p-4 sm:grid-cols-3 sm:p-6">
        <Field label="Vendor" htmlFor="rs-v"><select id="rs-v" className={fieldClass} value={v.vendorId} onChange={set("vendorId")}><option value="">Pick a vendor</option>{state.vendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        {all.length > 1 && <Field label="Currency" htmlFor="rs-c"><select id="rs-c" className={fieldClass} value={currency} onChange={(e) => setPicked(e.target.value)}>{all.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>}
        <Field label="Name (optional)" htmlFor="rs-l"><input id="rs-l" className={fieldClass} maxLength={80} value={v.label} onChange={set("label")} /></Field>
        <Field label="Word on the bill line" htmlFor="rs-m"><input id="rs-m" className={fieldClass} maxLength={80} value={v.match} onChange={set("match")} /></Field>
        <Field label="Unit price" htmlFor="rs-p"><input id="rs-p" inputMode="decimal" className={fieldClass} value={v.price} onChange={set("price")} /></Field>
        <Field label="Unit (optional)" htmlFor="rs-u"><input id="rs-u" className={fieldClass} maxLength={20} value={v.unit} onChange={set("unit")} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="From" htmlFor="rs-f"><input id="rs-f" type="date" className={fieldClass} value={v.from} onChange={set("from")} /></Field><Field label="Until" htmlFor="rs-t"><input id="rs-t" type="date" className={fieldClass} value={v.to} onChange={set("to")} /></Field></div>
        <div className="flex items-center gap-3 sm:col-span-3"><Button type="submit" variant="primary">Save rate</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
      </form>
    </Card>
  );
}

/** Load or clear the fictional bills, statements and rates that show every check. */
export function ReconSampleCard() {
  const { store, state } = useRecon();
  const has = hasReconSample(state.invoices, store);
  return (
    <section aria-label="Sample data" data-testid="recon-sample" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card p-4 ring-1 ring-border sm:p-5">
      <p className="flex items-center gap-2 text-sm"><FlaskConical className="size-4 shrink-0 text-muted-foreground" aria-hidden /><span>{has ? "Sample bills, a credit note, statements and dated rates are loaded. They are fictional." : "See every check work on fictional bills, a credit note, statements and dated rates. Nothing of yours is changed."}</span></p>
      {has ? <Button size="sm" onClick={removeReconSample}>Remove the sample</Button> : <Button size="sm" onClick={() => loadReconSample(state.invoices)}>Load example checks</Button>}
    </section>
  );
}
