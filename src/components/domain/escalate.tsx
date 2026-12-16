"use client";
import { senderName } from "@/lib/sender";
import { useState } from "react";
import { copySensitive } from "@/lib/clipboard";
import { invoiceExposure, today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { buildRailLetter, JURISDICTIONS, RAIL_LABEL, railsFor, type CardNetwork, type Jurisdiction, type Rail } from "@/lib/escalation-rails";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";
import { dossierLines, milestonesFor } from "@/lib/audit/evidenceTimeline";
import { logMilestone, useTimeline } from "@/lib/leverage-store";

const KEY = "overbill:jurisdiction";
const saved = (): Jurisdiction => { try { const v = localStorage.getItem(KEY); return JURISDICTIONS.some((j) => j.id === v) ? (v as Jurisdiction) : "NL"; } catch { return "NL"; } };

export function EscalationGenerator({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const [shown, setShown] = useState(false);
  return (
    <Disclosure className="mb-4" title="Escalation and chargeback letters" subtitle="Direct debit, card, dispute body or itemised medical bill">
      {shown ? <Form inv={inv} open={open} /> : <Button onClick={() => setShown(true)}>Draft a letter</Button>}
    </Disclosure>
  );
}

function Form({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const sender = senderName(useAppState().user);
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction>(saved);
  const rails = railsFor(jurisdiction, !!inv.medical);
  const [picked, setRail] = useState<Rail>(rails[0]);
  const rail = rails.includes(picked) ? picked : rails[0];
  const [network, setNetwork] = useState<CardNetwork>("visa");
  const [debitDate, setDebitDate] = useState("");
  const [last4, setLast4] = useState("");
  const [copied, setCopied] = useState(false);
  const log = useTimeline();
  const steps = milestonesFor(log, { invoiceId: inv.id });
  const disputedCents = Math.round(invoiceExposure(open, inv.total).times(100).toNumber());
  const letter = buildRailLetter({ rail, jurisdiction, invoice: inv, findings: open, disputedCents, sender, today: today(), debitDate: debitDate || undefined, network, cardLast4: last4 || undefined, timeline: dossierLines(steps, log) });
  const text = "error" in letter ? "" : `Subject: ${letter.subject}\n\n${letter.body}`;
  const select = <T extends string>(label: string, value: T, onChange: (v: T) => void, options: { id: T; label: string }[]) => (
    <label className="min-w-0 text-xs text-muted-foreground">{label}<select className={fieldClass} value={value} onChange={(e) => { setCopied(false); onChange(e.target.value as T); }}>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
  );
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-2">
        {select("Where you live", jurisdiction, (v) => { setJurisdiction(v); try { localStorage.setItem(KEY, v); } catch { /* storage blocked: the choice still applies until the tab closes */ } }, JURISDICTIONS)}
        {select("Route", rail, setRail, rails.map((id) => ({ id, label: RAIL_LABEL[id] })))}
        {(rail === "sepa_dd" || rail === "card") && <label className="text-xs text-muted-foreground">{rail === "card" ? "Transaction date" : "Date debited"}<input type="date" max={today()} className={fieldClass} value={debitDate} onChange={(e) => setDebitDate(e.target.value)} /></label>}
        {rail === "card" && select("Card", network, setNetwork, [{ id: "visa", label: "Visa" }, { id: "mastercard", label: "Mastercard" }])}
        {rail === "card" && <label className="text-xs text-muted-foreground">Last 4 digits (optional)<input inputMode="numeric" maxLength={4} className={fieldClass} value={last4} onChange={(e) => setLast4(e.target.value)} /></label>}
      </div>
      {"error" in letter ? <p role="status">{letter.error}</p> : <>
        {letter.deadline && <p className="font-medium">{rail === "sepa_dd" ? "Send before" : "Reply date asked"}: {letter.deadline}</p>}
        <textarea readOnly aria-label="Letter draft" className={`${fieldClass} h-64 py-2 font-mono text-xs`} value={text} />
        <ul className="list-disc pl-5 text-xs text-muted-foreground">{letter.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => { void copySensitive(text); setCopied(true); }}>{copied ? "Copied" : "Copy letter"}</Button>
          <Button onClick={() => { void logMilestone({ kind: "dispute_sent", vendorId: inv.vendorId, invoiceId: inv.id, summary: `${RAIL_LABEL[rail]} letter sent for ${inv.number}`, amountCents: disputedCents, currency: inv.currency }); }}>Log as sent</Button>
          <Button onClick={() => downloadBlob(text, `letter-${rail}-${inv.number.replace(/[^\w-]/g, "_")}.txt`, "text/plain")}>Download</Button>
        </div></>}
    </div>
  );
}
