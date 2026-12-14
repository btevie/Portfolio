"use client";
import { requestPaid } from "@/components/pay-guard";
import { isTypingTarget } from "@/lib/keys";
import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { fxView } from "@/lib/fx-lock";
import { balanceDue, converted, earlierRead, readField } from "@/lib/bill-ops";
import { actions, getSnapshotState, useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { redactForShare } from "@/security/share-redact";
import { evidenceExport } from "@/lib/ledger/lineage";
import { loadStatements } from "@/lib/recon/store";
import { evidenceBundleHtml } from "@/lib/evidence-bundle";
import { buildBundleManifest } from "@/security/manifest";
import { citationLines, citationsFor } from "@/lib/citations";
import { liveFindings, longitudinalSignals } from "@/lib/longitudinal";
import { localISODate } from "@/lib/parse-guards";
import { auditAll } from "@/lib/data/selectors";
import { CURRENCIES } from "@/lib/currencies";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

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
    <Button onClick={() => {
      const ids = new Set(findings.map((f) => f.id));
      const html = evidenceBundleHtml({ invoice: inv, findings, history: state.invoices, reasons: state.decisionReasons, decisions: state.decisions, allFindings: auditAll(state)[inv.id]?.findings, signals: longitudinalSignals(state, localISODate(), liveFindings(state, auditAll(state))).filter((s) => s.invoiceIds.includes(inv.id)), cases: state.recovery.filter((r) => r.invoiceId === inv.id || (r.findingId && ids.has(r.findingId))) }, new Date(), { redact: hide, state, sources: Object.fromEntries(findings.map((f) => [f.id, citationLines(citationsFor(f, inv, { contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), invoices: state.invoices }))])) });
      const name = `overbill-evidence-${hide ? "redacted-" : ""}${inv.number.replace(/[^\p{L}\p{N}-]+/gu, "_") || "invoice"}.html`;
      downloadBlob(new Blob([html], { type: "text/html" }), name);
      void buildBundleManifest([{ name, content: html }]).then((m) => downloadBlob(new Blob([JSON.stringify(m, null, 2)], { type: "application/json" }), `${name}.manifest.json`));
    }}><FileText className="size-4" aria-hidden />Download evidence summary</Button>
    <Button onClick={() => {
      const json = evidenceExport(state, inv, findings, localISODate(), loadStatements());
      downloadBlob(new Blob([hide ? redactForShare(json, state) : json], { type: "application/json" }), `overbill-records-${hide ? "redacted-" : ""}${inv.date}.json`);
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
  return (
    <Disclosure className="mb-4" title="Pinned exchange rate" subtitle={inv.fx ? `${formatMoney(converted(inv.total, inv.fx), inv.fx.to)} at ${inv.fx.rate}, ${inv.fx.date}` : "Fix a converted figure for this bill"}>
      <form className="grid gap-2 text-sm sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); const nr = nowRate.trim().replace(",", "."); setError(actions.pinRate(inv.id, { to, rate: rate.trim().replace(",", "."), date, ...(nr ? { nowRate: nr, nowDate: nowDate || localISODate() } : {}) }) ?? ""); }}>
        <label className="grid gap-1">Convert to<select className={fieldClass} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose</option>{CURRENCIES.filter((c) => c !== inv.currency).map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className="grid gap-1">1 {inv.currency} equals<input inputMode="decimal" className={fieldClass} value={rate} onChange={(e) => setRate(e.target.value)} /></label>
        <label className="grid gap-1">Rate date<input type="date" className={fieldClass} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="grid gap-1">Current rate (optional)<input inputMode="decimal" className={fieldClass} value={nowRate} onChange={(e) => setNowRate(e.target.value)} /></label>
        <label className="grid gap-1">Current rate date<input type="date" className={fieldClass} value={nowDate} onChange={(e) => setNowDate(e.target.value)} /></label>
        {inv.fx?.nowRate && (() => { const v = fxView(inv.total, inv.fx, inv.date); return <p className="num text-xs sm:col-span-3">On the bill date: {formatMoney(v.atBill, v.to)}. Now: {v.now ? formatMoney(v.now, v.to) : "-"}{v.change ? ` (${D(v.change).gte(0) ? "+" : ""}${v.change})` : ""}.{v.refStale ? " The reference rate is more than a week from the bill date." : ""}</p>; })()}
        <div className="flex flex-wrap gap-2 sm:col-span-3"><Button type="submit">Pin rate</Button>{inv.fx && <Button onClick={() => actions.pinRate(inv.id, null)}>Remove</Button>}</div>
        <p className="text-xs text-muted-foreground sm:col-span-3">You enter the rate. It is shown beside this bill only; totals never add currencies together.</p>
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
