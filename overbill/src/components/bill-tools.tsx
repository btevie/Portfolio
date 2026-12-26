"use client";
import { ProOnly } from "@/components/upgrade";
import { todayISO } from "@/lib/calendar-date";
import { requestPaid } from "@/components/pay-guard";
import { isTypingTarget } from "@/lib/keys";
import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { fxView } from "@/lib/fx-lock";
import { fxSettlement } from "@/lib/engine/fx-settlement";
import { retentionView } from "@/lib/engine/retention";
import { replacementChain } from "@/lib/ledger/supersede";
import { balanceDue, converted, earlierRead, readField } from "@/lib/bill-ops";
import { actions, getSnapshotState, useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { evidenceExport } from "@/lib/ledger/lineage";
import { loadStatements } from "@/lib/recon/store";
import { evidenceBundleHtml } from "@/lib/evidence-bundle";
import { buildBundleManifest } from "@/security/manifest";
import { citationLines, citationsFor } from "@/lib/citations";
import { liveFindings, longitudinalSignals } from "@/lib/longitudinal";
import { localISODate } from "@/lib/parse-guards";
import { auditAll, disputeRangeFor } from "@/lib/data/selectors";
import { CURRENCIES } from "@/lib/currencies";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

/** Cancel a bill the vendor withdrew, or point it at the corrected bill that replaced it. Reversible. */
export function VoidBill({ inv, others }: { inv: Invoice; others: Invoice[] }) {
  const [reason, setReason] = useState(""), [by, setBy] = useState(""), [error, setError] = useState("");
  const candidates = others.filter((o) => o.id !== inv.id && !o.voided && o.vendorId === inv.vendorId && o.currency === inv.currency);
  if (inv.isCredit) return null;
  if (inv.voided) {
    return (
      <Disclosure className="mb-4" title="This bill is voided" subtitle={`${inv.voided.on}${inv.voided.reason ? `: ${inv.voided.reason}` : ""}. It is not owed and not counted as spend.`}>
        {inv.voided.supersededBy && (() => { const c = replacementChain(others, inv.id); return c.head && (c.end === "bill" || c.end === "credit") ? <p className="mb-2 text-sm">{c.end === "credit" ? "Reversed by credit memo" : "Replaced by"} {c.head.number}{c.ids.length > 2 ? ` (through ${c.ids.length - 1} re-issues)` : ""}.</p> : <p role="alert" className="mb-2 text-sm text-bad">The replacement link is broken: the replacement is missing or was voided.</p>; })()}
        <Button onClick={() => actions.restoreInvoice(inv.id)}>Remove the void</Button>
      </Disclosure>
    );
  }
  return (
    <Disclosure className="mb-4" title="Void this bill" subtitle="The vendor cancelled it, or a corrected bill or credit memo replaced it">
      <form className="space-y-2 text-sm" onSubmit={(e) => { e.preventDefault(); setError(actions.voidInvoice(inv.id, todayISO(), { reason, supersededBy: by || undefined }) ?? ""); }}>
        <label htmlFor="void-reason" className="block">Why (optional)</label>
        <input id="void-reason" className={`${fieldClass} max-w-md`} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        {candidates.length > 0 && <><label htmlFor="void-by" className="block">Replaced by</label>
        <select id="void-by" className={`${fieldClass} max-w-md`} value={by} onChange={(e) => setBy(e.target.value)}><option value="">Nothing: cancelled</option>{candidates.map((o) => <option key={o.id} value={o.id}>{o.isCredit ? "Credit memo " : ""}{o.number} · {o.date}</option>)}</select></>}
        <div><Button type="submit">Void bill</Button></div>
        <p className="text-xs text-muted-foreground">The bill stays on record. Anything already paid on it is shown as money to get back.</p>
        {error && <p role="alert" className="text-bad">{error}</p>}
      </form>
    </Disclosure>
  );
}

/** Pay part of a bill and keep the rest held. */
export function PartialPayment({ inv, exposure }: { inv: Invoice; exposure: string }) {
  const clear = D(inv.total).minus(D(exposure)).toFixed(2);
  const [v, setV] = useState(Number(exposure) > 0 && Number(clear) > 0 ? clear : "");
  const [error, setError] = useState("");
  if (inv.paymentStatus === "paid") return null;
  const m = (x: string) => formatMoney(x, inv.currency);
  return (
    <Disclosure className="mb-4" title="Pay part, hold the rest" subtitle={inv.paidAmount ? `${m(inv.paidAmount)} paid, ${m(balanceDue(inv))} held` : "Record paying the undisputed amount"}>
      <form className="space-y-2 text-sm" onSubmit={(e) => { e.preventDefault(); setError(actions.setPartialPayment(inv.id, v) ?? ""); }}>
        <label htmlFor="part-paid" className="block">Amount you paid ({inv.currency})</label>
        <div className="flex flex-wrap gap-2">
          <input id="part-paid" inputMode="decimal" className={`${fieldClass} max-w-40`} value={v} onChange={(e) => setV(e.target.value)} />
          <Button type="submit">Record part payment</Button>
          {inv.paidAmount && <Button onClick={() => { actions.setPartialPayment(inv.id, ""); setError(""); }}>Remove</Button>}
        </div>
        <p className="text-xs text-muted-foreground">This only records what you did. Overbill pays nothing.</p>
        {error && <p role="alert" className="text-bad">{error}</p>}
      </form>
    </Disclosure>
  );
}

export function EvidenceDownload({ inv, findings }: { inv: Invoice; findings: AuditFinding[] }) {
  const state = useAppState();
  const [hide, setHide] = useState(false);
  if (!findings.length) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1">
    <ProOnly feature="dispute-pack">
    <Button onClick={() => {
      const ids = new Set(findings.map((f) => f.id));
      const html = evidenceBundleHtml({ invoice: inv, findings, interval: disputeRangeFor(state, inv.id), history: state.invoices, reasons: state.decisionReasons, decisions: state.decisions, allFindings: auditAll(state)[inv.id]?.findings, signals: longitudinalSignals(state, localISODate(), liveFindings(state, auditAll(state))).filter((s) => s.invoiceIds.includes(inv.id)), cases: state.recovery.filter((r) => r.invoiceId === inv.id || (r.findingId && ids.has(r.findingId))) }, new Date(), { redact: hide, state, sources: Object.fromEntries(findings.map((f) => [f.id, citationLines(citationsFor(f, inv, { contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), invoices: state.invoices }))])) });
      const name = `overbill-evidence-${hide ? "redacted" : inv.number.replace(/[^\p{L}\p{N}-]+/gu, "_") || "invoice"}.html`;
      downloadBlob(new Blob([html], { type: "text/html" }), name);
      void buildBundleManifest([{ name, content: html }]).then((m) => downloadBlob(new Blob([JSON.stringify(m, null, 2)], { type: "application/json" }), `${name}.manifest.json`));
    }}><FileText className="size-4" aria-hidden />Download evidence summary</Button>
    </ProOnly>
    <Button onClick={() => {
      const json = evidenceExport(state, inv, findings, localISODate(), loadStatements(), hide);
      downloadBlob(new Blob([json], { type: "application/json" }), `overbill-records-${hide ? "redacted-" : ""}${inv.date}.json`);
    }}>Records (JSON)</Button>
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={hide} onChange={(e) => setHide(e.target.checked)} />Hide names and numbers</label>
    </div>
  );
}

export function EarlierReadNotice({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const older = earlierRead(inv, state.invoices);
  if (!older) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/50 px-4 py-3 text-sm">
      <p>An earlier read of this bill holds details you entered. If this is a re-read, replace the earlier copy and keep them.</p>
      <Button size="sm" onClick={() => actions.replaceEarlierRead(older.id, inv.id)}>Replace earlier copy</Button>
    </div>
  );
}

function EditRow({ inv, field, label, type = "text" }: { inv: Invoice; field: string; label: string; type?: string }) {
  const current = readField(inv, field) ?? "";
  const [v, setV] = useState(current);
  const [seen, setSeen] = useState(current);
  const [error, setError] = useState("");
  if (seen !== current) { setSeen(current); setV(current); } // follows undo and other tabs
  const edit = inv.edits?.[field];
  const id = `edit-${field}`;
  return (
    <form className="grid gap-1" onSubmit={(e) => { e.preventDefault(); setError(actions.editInvoiceField(inv.id, field, v) ?? ""); }}>
      <label htmlFor={id} className="text-xs font-medium">{label} <span className="font-normal text-muted-foreground">{edit ? `edited by you, read as ${edit.from}` : "as read"}</span></label>
      <div className="flex gap-2"><input id={id} type={type} className={fieldClass} value={v} onChange={(e) => setV(e.target.value)} /><Button size="sm" type="submit" disabled={v.trim() === current} aria-label={`Save ${label}`}>Save</Button></div>
      {error && <p role="alert" className="text-xs text-bad">{error}</p>}
    </form>
  );
}

export function CorrectFigures({ inv }: { inv: Invoice }) {
  const n = Object.keys(inv.edits ?? {}).length;
  return (
    <Disclosure className="mb-4" title="Correct the figures" subtitle={n ? `${n} edited by you` : "Fix something that was read wrongly"}>
      <div className="grid gap-3 sm:grid-cols-2">
        <EditRow inv={inv} field="vendorName" label="Vendor name" />
        <EditRow inv={inv} field="number" label="Invoice number" />
        <EditRow inv={inv} field="date" label="Invoice date" type="date" />
        <EditRow inv={inv} field="dueDate" label="Due date" type="date" />
        <EditRow inv={inv} field="taxAmount" label="Tax amount" />
        <EditRow inv={inv} field="total" label="Total" />
      </div>
      <details className="mt-3"><summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">Line prices</summary>
        <div className="grid gap-3 sm:grid-cols-2">{inv.lineItems.slice(0, 40).flatMap((l) => [
          <EditRow key={`${l.id}u`} inv={inv} field={`line:${l.id}:unitPrice`} label={`${l.description}: unit price`} />,
          <EditRow key={`${l.id}t`} inv={inv} field={`line:${l.id}:total`} label={`${l.description}: line total`} />,
        ])}</div>
      </details>
    </Disclosure>
  );
}

export function PinnedRate({ inv }: { inv: Invoice }) {
  const preferred = useAppState().settings.currency;
  const [to, setTo] = useState(inv.fx?.to ?? (preferred !== inv.currency ? preferred : ""));
  const [rate, setRate] = useState(inv.fx?.rate ?? "");
  const [date, setDate] = useState(inv.fx?.date ?? inv.date);
  const [nowRate, setNowRate] = useState(inv.fx?.nowRate ?? "");
  const [nowDate, setNowDate] = useState(inv.fx?.nowDate ?? "");
  const [error, setError] = useState("");
  const [sRate, setSRate] = useState(""), [sDate, setSDate] = useState(""), [sError, setSError] = useState("");
  const split = fxSettlement(inv);
  return (
    <Disclosure className="mb-4" title="Pinned exchange rate" subtitle={inv.fx ? `${formatMoney(converted(inv.total, inv.fx), inv.fx.to)} at ${inv.fx.rate}, ${inv.fx.date}` : "Fix a converted figure for this bill"}>
      <form className="grid gap-2 text-sm sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); const nr = nowRate.trim().replace(",", "."); setError(actions.pinRate(inv.id, { to, rate: rate.trim().replace(",", "."), date, ...(nr ? { nowRate: nr, nowDate: nowDate || localISODate() } : {}), ...(inv.fx?.settledRate ? { settledRate: inv.fx.settledRate, settledDate: inv.fx.settledDate } : {}) }) ?? ""); }}>
        <label className="grid gap-1">Convert to<select className={fieldClass} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose</option>{CURRENCIES.filter((c) => c !== inv.currency).map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className="grid gap-1">1 {inv.currency} equals<input inputMode="decimal" className={fieldClass} value={rate} onChange={(e) => setRate(e.target.value)} /></label>
        <label className="grid gap-1">Rate date<input type="date" className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="grid gap-1">Current rate (optional)<input inputMode="decimal" className={fieldClass} value={nowRate} onChange={(e) => setNowRate(e.target.value)} /></label>
        <label className="grid gap-1">Current rate date<input type="date" className={fieldClass} value={nowDate} onChange={(e) => setNowDate(e.target.value)} /></label>
        {inv.fx?.nowRate && (() => { const v = fxView(inv.total, inv.fx, inv.date, inv.currency); return <p className="num text-xs sm:col-span-3">Billed {formatMoney(inv.total, inv.currency)} ({v.from}). On the bill date: {formatMoney(v.atBill, v.to)} ({v.to}). Now: {v.now ? formatMoney(v.now, v.to) : "-"}{v.change ? ` (${D(v.change).gte(0) ? "+" : ""}${v.change})` : ""}.{v.refStale ? " The reference rate is more than a week from the bill date." : ""}</p>; })()}
        <div className="flex flex-wrap gap-2 sm:col-span-3"><Button type="submit">Pin rate</Button>{inv.fx && <Button onClick={() => actions.pinRate(inv.id, null)}>Remove</Button>}</div>
        <p className="text-xs text-muted-foreground sm:col-span-3">You enter the rate. It is shown beside this bill only; totals never add currencies together.</p>
        {error && <p role="alert" className="text-bad sm:col-span-3">{error}</p>}
      </form>
      {inv.fx && (
        <div className="mt-3 space-y-2 border-t pt-3 text-sm">
          {split ? (
            <p className="num">Settled at {split.settleRate} on {inv.fx.settledDate}: {formatMoney(split.billedAtSettlement, split.to)} against {formatMoney(split.billedAtCapture, split.to)} at capture. Currency movement {formatMoney(split.fxEffect, split.to, { signed: true })}. A pricing difference would show separately; none is recorded here.</p>
          ) : (
            <form className="grid gap-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); setSError(actions.recordSettlement(inv.id, sRate.trim().replace(",", "."), sDate || localISODate()) ?? ""); }}>
              <label className="grid gap-1">Rate it settled at<input inputMode="decimal" className={fieldClass} value={sRate} onChange={(e) => setSRate(e.target.value)} /></label>
              <label className="grid gap-1">Day it settled<input type="date" className={fieldClass} value={sDate} onChange={(e) => setSDate(e.target.value)} /></label>
              <div className="flex items-end"><Button type="submit">Record settlement</Button></div>
              <p className="text-xs text-muted-foreground sm:col-span-3">From your bank or card statement. Kept beside the pinned rate, which never changes, so currency movement is not mistaken for an overcharge. Recorded once.</p>
              {sError && <p role="alert" className="text-bad sm:col-span-3">{sError}</p>}
            </form>
          )}
        </div>
      )}
    </Disclosure>
  );
}

/** When a discount on this bill runs out, so the rise that follows is not mistaken for an unannounced one. Kept on this device. */
export function PromoPanel({ inv }: { inv: Invoice }) {
  const p = inv.promo;
  const [ends, setEnds] = useState(p?.ends ?? ""), [match, setMatch] = useState(p?.match ?? ""), [price, setPrice] = useState(p?.standardPrice ?? "");
  const [error, setError] = useState("");
  if (inv.isCredit) return null;
  return (
    <Disclosure className="mb-4" title="Promo or discount end" subtitle={p ? `Discounted until ${p.ends}` : "Record when a discounted price runs out"}>
      <form className="grid gap-2 text-sm sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); const n = price.trim().replace(",", "."); setError(actions.setPromo(inv.id, { ends, ...(match.trim() ? { match: match.trim().slice(0, 120) } : {}), ...(n ? { standardPrice: n } : {}) }) ?? ""); }}>
        <label className="grid gap-1">Last discounted day<input type="date" required className={fieldClass} value={ends} onChange={(e) => setEnds(e.target.value)} /></label>
        <label className="grid gap-1">Line contains (optional)<input className={fieldClass} maxLength={120} value={match} onChange={(e) => setMatch(e.target.value)} /></label>
        <label className="grid gap-1">Unit price after (optional)<input inputMode="decimal" className={`${fieldClass} tabular-nums`} value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2 sm:col-span-3"><Button type="submit">Save</Button>{p && <Button onClick={() => actions.setPromo(inv.id, null)}>Remove</Button>}</div>
        {error && <p role="alert" className="text-bad sm:col-span-3">{error}</p>}
      </form>
    </Disclosure>
  );
}

/** Holdback withheld under the contract: tracked apart from any disputed difference. */
export function RetentionPanel({ inv }: { inv: Invoice }) {
  const r = inv.retention, view = retentionView(inv, localISODate());
  const [amount, setAmount] = useState(r?.amount ?? ""), [rate, setRate] = useState(r?.rate ?? ""), [inTotal, setInTotal] = useState(r?.inTotal ?? true);
  const [releaseOn, setReleaseOn] = useState(r?.releaseOn ?? ""), [released, setReleased] = useState(r?.releasedAmount ?? ""), [releasedOn, setReleasedOn] = useState(r?.releasedOn ?? "");
  const [error, setError] = useState("");
  if (inv.isCredit) return null;
  const n = (v: string) => v.trim().replace(",", ".");
  return (
    <Disclosure className="mb-4" title="Retention / holdback" subtitle={view ? `${formatMoney(view.outstanding, inv.currency)} still held back${view.releaseDue ? ": release is due" : ""}` : "Money held back under the contract until a later release"}>
      <form className="grid gap-2 text-sm sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); setError(actions.setRetention(inv.id, { amount: n(amount), inTotal, ...(n(rate) ? { rate: n(rate) } : {}), ...(releaseOn ? { releaseOn } : {}), ...(n(released) ? { releasedAmount: n(released), releasedOn: releasedOn || localISODate() } : {}) }) ?? ""); }}>
        <label className="grid gap-1">Amount held back<input inputMode="decimal" className={fieldClass} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="grid gap-1">Contract rate % (optional)<input inputMode="decimal" className={fieldClass} value={rate} onChange={(e) => setRate(e.target.value)} /></label>
        <label className="grid gap-1">Release due (optional)<input type="date" className={fieldClass} value={releaseOn} onChange={(e) => setReleaseOn(e.target.value)} /></label>
        <label className="flex items-center gap-2 sm:col-span-3"><input type="checkbox" checked={inTotal} onChange={(e) => setInTotal(e.target.checked)} />The printed total is already after the holdback</label>
        <label className="grid gap-1">Released so far<input inputMode="decimal" className={fieldClass} value={released} onChange={(e) => setReleased(e.target.value)} /></label>
        <label className="grid gap-1">Released on<input type="date" className={fieldClass} value={releasedOn} onChange={(e) => setReleasedOn(e.target.value)} /></label>
        {view?.rateGap && D(view.rateGap).abs().gt(0) && <p className="num text-xs sm:col-span-3">At {r?.rate}% the holdback would be {view.expectedAtRate && formatMoney(view.expectedAtRate, inv.currency)}; this one differs by {formatMoney(view.rateGap, inv.currency, { signed: true })}. That is a question about the holdback, not a billing error.</p>}
        <div className="flex flex-wrap gap-2 sm:col-span-3"><Button type="submit">Save</Button>{r && <Button onClick={() => actions.setRetention(inv.id, null)}>Remove</Button>}</div>
        <p className="text-xs text-muted-foreground sm:col-span-3">A holdback you are entitled to is not counted as a total that does not add up, and is not payable until released.</p>
        {error && <p role="alert" className="text-bad sm:col-span-3">{error}</p>}
      </form>
    </Disclosure>
  );
}

/** J/K step through findings; on the focused one C confirms, X dismisses, O reopens. P marks the bill paid. */
export function FindingKeys({ inv }: { inv: Invoice }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.isComposing || isTypingTarget(t) || (t && (t.closest('[role="dialog"],[role="menu"],[role="listbox"]')))) return;
      const k = e.key.toLowerCase();
      const cards = [...document.querySelectorAll<HTMLElement>("[data-finding]")].filter((c) => c.offsetParent !== null);
      const at = cards.findIndex((c) => c.contains(document.activeElement));
      if (k === "j" || k === "k") {
        const next = cards[at < 0 ? 0 : Math.max(0, Math.min(cards.length - 1, at + (k === "j" ? 1 : -1)))];
        if (next) { e.preventDefault(); next.focus(); next.scrollIntoView({ block: "nearest" }); }
      } else if (at >= 0 && (k === "c" || k === "x" || k === "o")) {
        e.preventDefault();
        actions.decideWithUndo(cards[at].dataset.finding!, k === "c" ? "confirmed" : k === "x" ? "dismissed" : "open");
      } else if (k === "p" && !inv.isCredit && getSnapshotState().invoices.find((i) => i.id === inv.id)?.paymentStatus !== "paid") {
        e.preventDefault(); requestPaid(inv.id);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [inv.id, inv.isCredit]);
  return <p className="mb-3 hidden text-xs text-muted-foreground lg:block">Keys: J/K move between findings, C confirm, X dismiss, O reopen, P mark paid.</p>;
}


/** How the vendor converted its own price into this bill's currency, so the markup check has two rates for one pair to compare. */
export function ConversionCharged({ inv }: { inv: Invoice }) {
  const c = inv.fxCharged;
  const [from, setFrom] = useState(c?.from ?? "");
  const [amount, setAmount] = useState(c?.amount ?? "");
  const [rate, setRate] = useState(c?.rate ?? "");
  const [ref, setRef] = useState(c?.refRate ?? "");
  const [refDate, setRefDate] = useState(c?.refDate ?? inv.date);
  const [error, setError] = useState("");
  const n = (v: string) => v.trim().replace(",", ".");
  return (
    <Disclosure className="mb-4" title="Vendor currency conversion" subtitle={c ? `${formatMoney(c.amount, c.from)} converted at ${c.rate}${c.refRate ? `, reference ${c.refRate}` : ", no reference rate yet"}` : "Check a conversion for a hidden markup"}>
      <form className="grid gap-2 text-sm sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); setError(actions.setFxCharged(inv.id, { from: from as Invoice["currency"], amount: n(amount), rate: n(rate), ...(n(ref) ? { refRate: n(ref), refDate: refDate || inv.date } : {}) }) ?? ""); }}>
        <label className="grid gap-1">Vendor priced in<select className={fieldClass} value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose</option>{CURRENCIES.filter((x) => x !== inv.currency).map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
        <label className="grid gap-1">Their price{from ? ` in ${from}` : ""}<input inputMode="decimal" className={fieldClass} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="grid gap-1">Rate they used (1 {from || "unit"} = ? {inv.currency})<input inputMode="decimal" className={fieldClass} value={rate} onChange={(e) => setRate(e.target.value)} /></label>
        <label className="grid gap-1">Reference rate (same pair)<input inputMode="decimal" className={fieldClass} value={ref} onChange={(e) => setRef(e.target.value)} /></label>
        <label className="grid gap-1">Reference date<input type="date" className={fieldClass} value={refDate} onChange={(e) => setRefDate(e.target.value)} /></label>
        <div className="flex flex-wrap items-end gap-2"><Button type="submit">Save</Button>{c && <Button onClick={() => actions.setFxCharged(inv.id, null)}>Remove</Button>}</div>
        <p className="text-xs text-muted-foreground sm:col-span-3">Two rates for one currency pair are compared. The vendor&apos;s price stays in its own currency and is never added to this bill&apos;s totals.</p>
        {error && <p role="alert" className="text-bad sm:col-span-3">{error}</p>}
      </form>
    </Disclosure>
  );
}
