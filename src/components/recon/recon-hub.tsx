"use client";
import { reconDismissals } from "@/lib/override-stats";
import Link from "next/link";
import { useMemo, useState } from "react";
import { BadgeCheck, ChevronDown, ShieldCheck, Trash2 } from "lucide-react";
import { SlideView } from "@/components/ui/slide-view";
import { Button, Card, Field, fieldClass, LinkButton, PageHeader, Pill, PillTabs, SectionHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { fmtDate } from "@/lib/format";
import { confirmedCases, confirmedOn } from "@/lib/recon/hold";
import { linkFor, nearMatchText } from "@/lib/recon/near-match";
import { parseStatement, vendorCurrencies, vendorCurrency } from "@/lib/recon/reconcile";
import { reconActions } from "@/lib/recon/store";
import type { ReconFinding, ReconKind } from "@/lib/recon";
import type { Currency } from "@/lib/types";
import { BatchGroups, RateSchedule, ReconSampleCard } from "./batch-groups";
import { useRecon } from "./use-recon";

type Tab = "findings" | "quotes" | "statements" | "rates" | "holds";
const m = (v: string, c: string) => formatMoney(v, c as Currency);
const AMT = /^\d{1,9}(\.\d{1,6})?$/;
const KIND: Record<ReconKind, string> = {
  quote_rate_drift: "Quote price", quote_qty_drift: "Quote quantity", orphan_charge: "Orphan charge", statement_amount: "Statement amount", payment_mismatch: "Payment", credit_mismatch: "Credit",
  late_fee_in_dispute: "Late fee in dispute", wash_credit: "Wash credit", unit_scale: "Unit scale", compressed_window: "Short window", cutoff_shift: "Early cutoff", rate_reapplied: "Rate re-applied",
  line_header_offset: "Lines vs header", batch_mismatch: "Batch match", rate_schedule_drift: "Dated rate",
  balance_break: "Statement balance", balance_gap: "Balance gap", unapplied_credit: "Unapplied credit", dormant_vendor: "Dormant vendor", new_payee_risk: "New payee", payment_unmatched: "Unmatched payment", payment_misapplied: "Misapplied payment",
  stale_service: "Billed late", expired_po: "Closed PO", vague_lump_sum: "Vague lump sum", uncleared_payment: "Payment not shown",
  vendor_lookalike: "Look-alike name", remit_drift: "Account changed", approval_threshold: "Approval limit", off_cycle: "Extra bill", credit_aging: "Unused credit", disputed_rebill: "Billed again", figures_conflict: "Needs review", regime_shift: "New level", one_off_spike: "One-off", window_comovement: "Shifted together", insurer_delta: "Insurer figures",
};

/** Exact cents recovered, per currency, with the fee spelled out as zero. */
export function RecoverySnapshotCard() {
  const { snapshot } = useRecon();
  return (
    <section aria-label="Recovery snapshot" data-testid="snapshot" className="rounded-xl bg-card p-4 ring-1 ring-border sm:p-5">
      <p className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold"><span className="flex items-center gap-2"><BadgeCheck className="size-4 text-ok" aria-hidden />Recovery snapshot</span><Pill tone="ok">0% platform fee</Pill></p>
      {snapshot.rows.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Nothing recovered yet. When a vendor refunds or credits you, the exact amount shows here and you keep all of it.</p> : (
        <ul className="mt-2 space-y-2">{snapshot.rows.map((r) => (
          <li key={r.currency} data-testid="snapshot-row">
            <p className="num font-heading text-3xl font-semibold text-ok">{m(r.resolved, r.currency)}</p>
            <p className="text-xs text-muted-foreground"><span className="num">{m(r.received, r.currency)}</span> received · <span className="num">{m(r.applied, r.currency)}</span> credited · {r.cases} case{r.cases === 1 ? "" : "s"} · fee <span className="num">{m(snapshot.fee, r.currency)}</span> · you keep 100%{Number(r.outstanding) > 0 ? ` · ${m(r.outstanding, r.currency)} still promised or claimed` : ""}</p>
          </li>))}</ul>
      )}
      {snapshot.protectedUnits > 0 && <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-4" aria-hidden />{snapshot.activeHolds} rate hold{snapshot.activeHolds === 1 ? "" : "s"} watching{snapshot.breaches ? `, ${snapshot.breaches} breach${snapshot.breaches === 1 ? "" : "es"}` : ""}.</p>}
    </section>
  );
}

/** One line each until opened, so a long list can be read without much scrolling. */
function FindingRow({ f, dismissed, className }: { f: ReconFinding; dismissed: boolean; className?: string }) {
  return (
    <li className={className} data-testid="recon-finding" data-kind={f.kind}>
      <details className="group">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 py-2 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            <strong className="block text-sm">{f.title}</strong>
            <span className="mt-1 flex flex-wrap items-center gap-1.5"><Pill tone={f.severity === "high" ? "bad" : f.severity === "medium" ? "warn" : "neutral"}>{f.severity}</Pill><Pill>{KIND[f.kind]}</Pill></span>
          </span>
          {Number(f.amount) > 0 && <span className="num shrink-0 text-sm font-semibold">{m(f.amount, f.currency)}</span>}
          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="space-y-1 pb-3">
          <p className="text-sm text-muted-foreground">{f.detail}</p>
          <ul className="list-disc pl-5 text-xs text-muted-foreground">{f.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
          <p className="text-xs text-muted-foreground">{f.uncertainty}</p>
          <div className="flex flex-wrap gap-3 text-sm">
            {f.invoiceId && <Link className="inline-flex min-h-11 items-center font-medium text-primary hover:underline" href={`/invoices/${f.invoiceId}`}>Open the bill</Link>}
            <button type="button" className="min-h-11 cursor-pointer text-muted-foreground hover:text-foreground" onClick={() => (dismissed ? reconActions.restore(f.id) : reconActions.dismiss(f.id))}>{dismissed ? "Show again" : "Dismiss"}</button>
          </div>
        </div>
      </details>
    </li>
  );
}

/** Charges that sit just off a bill (a fee, a currency conversion): one click saves the match, and the leftover gap is then reported as a gap. */
function NearMatches() {
  const { nearMatches, store, state } = useRecon();
  if (!nearMatches.length) return null;
  return (
    <section aria-label="Suggested matches" data-testid="near-matches" className="mx-4 mt-3 rounded-xl bg-muted/60 p-3 sm:mx-6">
      <h3 className="text-sm font-semibold">Suggested matches</h3>
      <ul className="mt-1 divide-y divide-line">
        {nearMatches.map((n) => {
          const st = store.statements.find((s) => s.id === n.statementId), line = st?.lines.find((l) => l.id === n.lineId), bill = state.invoices.find((i) => i.id === n.invoiceId);
          if (!st || !line || !bill) return null;
          return (
            <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="min-w-0 flex-1">{nearMatchText(n, bill, line, (v) => m(v, st.currency))}</span>
              <Button size="sm" onClick={() => reconActions.addLink(linkFor(n))}>Match them</Button>
              <button type="button" className="min-h-9 cursor-pointer text-muted-foreground hover:text-foreground" onClick={() => reconActions.rejectGroup(n.id)}>Not this one</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** How many findings show before "Show all". */
const FIRST = 6;

function Findings({ go }: { go: (t: Tab) => void }) {
  const { findings, store, state, checking } = useRecon();
  const [kind, setKind] = useState<ReconKind | "all">("all"), [showGone, setShowGone] = useState(false), [showAll, setShowAll] = useState(false);
  const gone = new Set(store.dismissed);
  const open = findings.filter((f) => !gone.has(f.id) && (kind === "all" || f.kind === kind)), hidden = findings.filter((f) => gone.has(f.id));
  const kinds = [...new Set(findings.map((f) => f.kind))];
  const totals = useMemo(() => { const t = new Map<string, number>(); for (const f of findings.filter((x) => !gone.has(x.id))) t.set(f.currency, (t.get(f.currency) ?? 0) + Math.round(Number(f.amount) * 100)); return [...t]; }, [findings]); // eslint-disable-line react-hooks/exhaustive-deps -- `gone` follows the store
  return (
    <Card>
      <SectionHeader title="Findings" description="Reconciliation, dispute-period fees, wash credits, unit slips, short windows and re-applied rates. Anomalies to check, not verdicts." action={totals.length ? <span className="num text-sm font-semibold" title="Money in question across open findings. Some findings can overlap.">In question: {totals.map(([c, v]) => m((v / 100).toFixed(2), c)).join(" · ")}</span> : undefined} />
      <div className="flex gap-2 overflow-x-auto px-4 pt-3 sm:flex-wrap sm:px-6">
        {(["all", ...kinds] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`min-h-9 shrink-0 cursor-pointer rounded-full border px-3 text-xs font-medium ${kind === k ? "border-transparent bg-selected text-background" : "border-line text-muted-foreground hover:bg-muted"}`}>{k === "all" ? "All" : KIND[k]}</button>)}
      </div>
      <NearMatches />
      <p role="status" aria-live="polite" className="min-h-8 px-4 pt-3 text-sm text-muted-foreground sm:px-6" data-testid="recon-checking">{checking ? "Checking your bills against your statements. You can keep using the page." : ""}</p>
      <ul aria-busy={checking} className="divide-y divide-line px-4 sm:px-6" data-testid="recon-list">
        {open.length === 0 && (
          <li className="space-y-3 py-6 text-sm text-muted-foreground">
            {kind !== "all" ? <><p>No open findings of this kind.</p><Button size="sm" onClick={() => setKind("all")}>Show all findings</Button></>
              : !state.invoices.length ? <><p>Nothing to check yet. Add a bill first.</p><LinkButton href="/invoices/new" variant="primary">Check a bill</LinkButton></>
              : <><p>{store.quotes.length || store.statements.length ? "No open differences found." : "Nothing to check. Add a quote or a statement to compare your bills with. The checks on dates, units and fees run by themselves."}</p>
                <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => go("quotes")}>Add a quote</Button><Button size="sm" onClick={() => go("statements")}>Add a statement</Button><Button size="sm" onClick={() => go("rates")}>Add a dated rate</Button></div></>}
          </li>
        )}
        {open.map((f, i) => <FindingRow key={f.id} f={f} dismissed={false} className={!showAll && i >= FIRST ? "hidden print:list-item" : undefined} />)}
      </ul>
      {open.length > FIRST && <div className="border-t border-border/50 px-4 py-2 sm:px-6"><button type="button" aria-expanded={showAll} className="min-h-11 w-full cursor-pointer text-sm font-semibold text-primary hover:underline" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${open.length}`}</button></div>}
      {hidden.length > 0 && <div className="border-t border-border/50 px-4 py-2 sm:px-6"><button type="button" className="min-h-9 cursor-pointer text-sm text-muted-foreground" onClick={() => setShowGone(!showGone)}>{showGone ? "Hide" : "Show"} {hidden.length} dismissed</button>
        {showGone && <p className="text-xs text-muted-foreground">You dismissed: {reconDismissals(findings, store.dismissed).map((r) => `${KIND[r.kind]} ${r.dismissed} of ${r.raised}`).join(", ")}.</p>}
        {showGone && <ul className="divide-y divide-line">{hidden.map((f) => <FindingRow key={f.id} f={f} dismissed />)}</ul>}</div>}
    </Card>
  );
}

/** Only shown for a vendor that bills in more than one currency. */
export function CurrencyPick({ id, vendorId, value, onChange }: { id: string; vendorId: string; value: string; onChange: (v: string) => void }) {
  const { state } = useRecon();
  const all = vendorCurrencies(state.invoices, vendorId);
  if (all.length < 2) return null;
  return <Field label="Currency" htmlFor={id}><select id={id} className={fieldClass} value={all.includes(value as typeof all[number]) ? value : all[0]} onChange={(e) => onChange(e.target.value)}>{all.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>;
}

function VendorSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const { state } = useRecon();
  return (
    <>
      <select id={id} className={fieldClass} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Pick a vendor</option>{state.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
      {!state.vendors.length && <p className="mt-1 text-xs text-muted-foreground">No vendors yet. <Link href="/invoices/new" className="font-medium text-primary hover:underline">Check a bill</Link> and its vendor is added.</p>}
    </>
  );
}

function Quotes() {
  const { store, state } = useRecon();
  const [v, setV] = useState({ vendorId: "", label: "", match: "", unitPrice: "", qty: "", unit: "", validTo: "" }), [msg, setMsg] = useState("");
  const [picked, setPicked] = useState("");
  const currency = vendorCurrencies(state.invoices, v.vendorId).find((c) => c === picked) ?? vendorCurrency(state.invoices, v.vendorId, state.settings.currency);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  function add(e: React.FormEvent) {
    e.preventDefault(); const price = v.unitPrice.replace(",", "."), qty = v.qty.replace(",", ".");
    if (!v.vendorId) return setMsg("Pick the vendor."); if (!v.match.trim()) return setMsg("Enter the word the bill line uses, such as hosting.");
    if (!AMT.test(price) || Number(price) <= 0) return setMsg("Enter the quoted unit price, such as 100.00."); if (qty && (!AMT.test(qty) || Number(qty) <= 0)) return setMsg("Quantity must be a plain number.");
    reconActions.addQuote({ vendorId: v.vendorId, label: v.label.trim(), match: v.match.trim(), unitPrice: price, currency, ...(qty ? { qty } : {}), ...(v.unit.trim() ? { unit: v.unit.trim() } : {}), ...(v.validTo ? { validTo: v.validTo } : {}) });
    setV({ ...v, label: "", match: "", unitPrice: "", qty: "", unit: "" }); setMsg("Quote saved.");
  }
  return (
    <Card>
      <SectionHeader title="Quotes and contract baselines" description="What was agreed before billing. Each bill is compared on unit price and quantity; the overrun is split exactly between the two. Your saved contract rates are already checked by the main audit." />
      <ul className="divide-y divide-line px-4 sm:px-6">{store.quotes.map((q) => <li key={q.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span><strong>{state.vendors.find((x) => x.id === q.vendorId)?.name ?? "Vendor"}</strong> · {q.label || q.match} · {m(q.unitPrice, q.currency)}{q.qty ? ` x ${q.qty}` : ""}{q.validTo ? ` until ${fmtDate(q.validTo)}` : ""}</span>
        <button type="button" aria-label="Remove quote" className="grid size-9 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted" onClick={() => reconActions.removeQuote(q.id)}><Trash2 className="size-4" aria-hidden /></button></li>)}</ul>
      <form onSubmit={add} noValidate className="grid gap-4 border-t border-border/50 p-4 sm:grid-cols-3 sm:p-6">
        <Field label="Vendor" htmlFor="qt-v"><VendorSelect id="qt-v" value={v.vendorId} onChange={(x) => setV({ ...v, vendorId: x })} /></Field>
        <CurrencyPick id="qt-c" vendorId={v.vendorId} value={picked} onChange={setPicked} />
        <Field label="Quote name (optional)" htmlFor="qt-l"><input id="qt-l" className={fieldClass} maxLength={80} value={v.label} onChange={set("label")} /></Field>
        <Field label="Word on the bill line" htmlFor="qt-m"><input id="qt-m" className={fieldClass} maxLength={80} value={v.match} onChange={set("match")} /></Field>
        <Field label={v.vendorId ? `Quoted unit price (${currency})` : "Quoted unit price"} htmlFor="qt-p"><input id="qt-p" inputMode="decimal" className={fieldClass} value={v.unitPrice} onChange={set("unitPrice")} /></Field>
        <Field label="Agreed quantity (optional)" htmlFor="qt-q"><input id="qt-q" inputMode="decimal" className={fieldClass} value={v.qty} onChange={set("qty")} /></Field>
        <Field label="Valid until (optional)" htmlFor="qt-t"><input id="qt-t" type="date" className={fieldClass} value={v.validTo} onChange={set("validTo")} /></Field>
        <div className="flex items-center gap-3 sm:col-span-3"><Button type="submit" variant="primary">Save quote</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
      </form>
    </Card>
  );
}

function Statements() {
  const { store, state } = useRecon();
  const [v, setV] = useState({ vendorId: "", label: "", text: "" }), [msg, setMsg] = useState("");
  const [picked, setPicked] = useState("");
  const currency = vendorCurrencies(state.invoices, v.vendorId).find((c) => c === picked) ?? vendorCurrency(state.invoices, v.vendorId, state.settings.currency);
  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!v.vendorId) return setMsg("Pick the vendor."); const r = parseStatement(v.text); if (r.error) return setMsg(r.error);
    reconActions.addStatement({ vendorId: v.vendorId, label: v.label.trim() || "Statement", currency, lines: r.lines, ...(r.opening !== undefined ? { opening: r.opening } : {}), ...(r.closing !== undefined ? { closing: r.closing } : {}) }); setV({ ...v, text: "", label: "" }); setMsg(`Saved ${r.lines.length} lines.`);
  }
  return (
    <Card>
      <SectionHeader title="Vendor statements" description="Paste the lines of a statement or settlement record. Overbill matches them to your bills by reference, then by exact amount and date." />
      <ul className="divide-y divide-line px-4 sm:px-6">{store.statements.map((s) => <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm"><span><strong>{state.vendors.find((x) => x.id === s.vendorId)?.name ?? "Vendor"}</strong> · {s.label} · {s.lines.length} lines</span>
        <button type="button" aria-label="Remove statement" className="grid size-9 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted" onClick={() => reconActions.removeStatement(s.id)}><Trash2 className="size-4" aria-hidden /></button></li>)}</ul>
      <form onSubmit={add} noValidate className="grid gap-4 border-t border-border/50 p-4 sm:grid-cols-2 sm:p-6">
        <Field label="Vendor" htmlFor="st-v"><VendorSelect id="st-v" value={v.vendorId} onChange={(x) => setV({ ...v, vendorId: x })} /></Field>
        <CurrencyPick id="st-c" vendorId={v.vendorId} value={picked} onChange={setPicked} />
        <Field label="Name (optional)" htmlFor="st-l"><input id="st-l" className={fieldClass} maxLength={80} value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Field label="Lines: date, reference, description, amount" htmlFor="st-t" hint="A negative amount is a payment or a credit. If your amounts use commas (1.234,56), separate the columns with ; or paste from a spreadsheet."><textarea id="st-t" rows={6} className={`${fieldClass} h-auto py-2 font-mono`} placeholder={"2026-10-05, INV-1001, Hosting October, 120.00\n2026-10-09, , Payment received, -120.00"} value={v.text} onChange={(e) => setV({ ...v, text: e.target.value })} /></Field></div>
        <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" variant="primary">Save statement</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
      </form>
    </Card>
  );
}

function StatementsTab() { return <div className="space-y-4"><Statements /><BatchGroups /></div>; }

function Holds() {
  const { state, holds } = useRecon();
  const cases = confirmedCases(state.recovery);
  const [v, setV] = useState({ caseId: "", match: "", agreed: "", high: "" }), [msg, setMsg] = useState("");
  function add(e: React.FormEvent) {
    e.preventDefault(); const c = cases.find((x) => x.id === v.caseId), a = v.agreed.replace(",", "."), h = v.high.replace(",", ".");
    if (!c) return setMsg("Pick a recovered case."); if (!v.match.trim()) return setMsg("Enter the word the bill line uses."); if (!AMT.test(a) || Number(a) <= 0) return setMsg("Enter the unit price you got back."); if (h && !AMT.test(h)) return setMsg("The reversed price must be a plain amount.");
    reconActions.addHold({ vendorId: c.vendorId, vendorName: c.vendorName, match: v.match.trim(), agreedUnit: a, currency: c.currency, start: confirmedOn(c), caseId: c.id, ...(h ? { highUnit: h } : {}) });
    setV({ caseId: "", match: "", agreed: "", high: "" }); setMsg("Watching the next 90 days of bills.");
  }
  return (
    <Card>
      <SectionHeader title="90-day rate hold" description="After a vendor rolls a price back or credits you, every bill for the next 90 days is checked. If the higher rate returns, you get an alert with the exact amount." />
      <ul className="divide-y divide-line px-4 sm:px-6">
        {holds.length === 0 && <li className="py-4 text-sm text-muted-foreground">No holds yet. {cases.length ? "Start one below." : <>A hold can start once a dispute has money recovered or credited. <Link href="/disputes" className="font-medium text-primary hover:underline">Go to Disputes</Link></>}</li>}
        {holds.map((h) => (
          <li key={h.hold.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm" data-testid="hold">
            <span><strong>{h.hold.vendorName}</strong> · {h.hold.match} · {m(h.hold.agreedUnit, h.hold.currency)} a unit <span className="text-xs text-muted-foreground">since {fmtDate(h.hold.start)}</span></span>
            <span className="flex items-center gap-2"><Pill tone={h.state === "breached" ? "bad" : h.state === "clear" ? "ok" : "neutral"}>{h.state === "breached" ? `${h.breaches.length} breach${h.breaches.length === 1 ? "" : "es"}` : h.state === "clear" ? "Held for 90 days" : h.state === "empty" ? "Ended, no bill seen" : h.state === "waiting" ? "Waiting for a bill" : `${h.daysLeft} days left`}</Pill>
              <button type="button" aria-label="Remove hold" className="grid size-9 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted" onClick={() => reconActions.removeHold(h.hold.id)}><Trash2 className="size-4" aria-hidden /></button></span>
          </li>))}
      </ul>
      {cases.length > 0 && (
        <form onSubmit={add} noValidate className="grid gap-4 border-t border-border/50 p-4 sm:grid-cols-2 sm:p-6">
          <Field label="Recovered case" htmlFor="rh-c"><select id="rh-c" className={fieldClass} value={v.caseId} onChange={(e) => setV({ ...v, caseId: e.target.value })}><option value="">Pick a case</option>{cases.map((c) => <option key={c.id} value={c.id}>{c.vendorName} · {c.title}</option>)}</select></Field>
          <Field label="Word on the bill line" htmlFor="rh-m"><input id="rh-m" className={fieldClass} maxLength={80} value={v.match} onChange={(e) => setV({ ...v, match: e.target.value })} /></Field>
          <Field label="Unit price you got back" htmlFor="rh-a"><input id="rh-a" inputMode="decimal" className={fieldClass} value={v.agreed} onChange={(e) => setV({ ...v, agreed: e.target.value })} /></Field>
          <Field label="The higher price that was reversed (optional)" htmlFor="rh-h"><input id="rh-h" inputMode="decimal" className={fieldClass} value={v.high} onChange={(e) => setV({ ...v, high: e.target.value })} /></Field>
          <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" variant="primary">Start watching</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
        </form>)}
    </Card>
  );
}

export function ReconHub() {
  const [tab, setTab] = useState<Tab>("findings");
  const { findings, store } = useRecon();
  const open = findings.filter((f) => !store.dismissed.includes(f.id)).length;
  return (
    <>
      <PageHeader title="Reconcile and guard" description="Bills against quotes and statements, fees charged during a dispute, credits that hide rate rises, unit slips, short payment windows, and 90 days of rate-hold watch. Stays in this browser." />
      <div className="mb-4"><RecoverySnapshotCard /></div>
      <div className="mb-4"><ReconSampleCard /></div>
      <div className="mb-4"><PillTabs id="recon" label="Reconcile views" value={tab} onChange={setTab} items={[{ value: "findings", label: "Findings", count: open }, { value: "quotes", label: "Quotes" }, { value: "statements", label: "Statements" }, { value: "rates", label: "Rates by date" }, { value: "holds", label: "Rate holds" }]} /></div>
      <SlideView value={tab} order={["findings", "quotes", "statements", "rates", "holds"] as const}>{tab === "findings" && <Findings go={setTab} />}{tab === "quotes" && <Quotes />}{tab === "statements" && <StatementsTab />}{tab === "rates" && <RateSchedule />}{tab === "holds" && <Holds />}</SlideView>
    </>
  );
}
