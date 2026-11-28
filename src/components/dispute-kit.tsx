"use client";

import { useMemo, useState } from "react";
import { copySensitive } from "@/lib/clipboard";
import { CalendarPlus, Check, ClipboardCopy, Share2, MailPlus, Printer } from "lucide-react";
import { celebrate } from "@/lib/celebrate";
import { D } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { draftNote } from "@/lib/dispute";
import { followUpCalendar } from "@/lib/calendar";
import { shareFile, shareText, useCanShare } from "@/lib/share";
import { draftOpzegbrief, isPriceRise, OPZEG_LABEL, opzegbriefText, type OpzegReason } from "@/lib/opzegbrief";
import { availableRequests, buildDisputeKit, defaultRequest, disputePackHtml, kitSummaryText, REQUEST_LABEL, safeMailto, type DisputeRequest } from "@/lib/dispute-kit";
import { cn } from "@/lib/cn";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Textarea } from "@/components/ui/textarea";
import { UnfilledNotice } from "@/components/unfilled";
import { Button, Disclosure } from "@/components/ui";

const ALL = "all";

/**
 * Dispute kit for an invoice: pick a finding (or all of them), pick what you are asking for, then edit and copy the message.
 * Overbill never sends anything. Every finding is an unconfirmed anomaly until the user confirms it.
 */
export function DisputeKitEditor({ inv, findings, onDone }: { inv: Invoice; findings: AuditFinding[]; onDone: () => void }) {
  const canShare = useCanShare();
  const { state } = useAudited();
  const sender = state.user.name;
  const [scope, setScope] = useState<string>(findings.length === 1 ? findings[0].id : ALL);
  const finding = findings.find((f) => f.id === scope);
  const [requests, setRequests] = useState<Record<string, DisputeRequest>>({});
  const request: DisputeRequest = finding ? (requests[finding.id] && availableRequests(finding).includes(requests[finding.id]) ? requests[finding.id] : defaultRequest(finding)) : "explain";
  // Edits are remembered per finding and per ask, so switching around never throws away what you typed.
  const [edits, setEdits] = useState<Record<string, string>>({});
  // Price went up: offer the Dutch penalty-free cancellation letter (opzegbrief) next to the dispute note.
  const rise = (finding ? [finding] : findings).find(isPriceRise);
  const [letter, setLetter] = useState<OpzegReason | null>(null);
  const activeLetter = rise ? letter : null;
  const key = activeLetter ? `opzeg|${activeLetter}` : `${scope}|${finding ? request : ""}`;
  const kit = useMemo(() => (finding ? buildDisputeKit(inv, finding, state.decisions[finding.id], sender, request) : null), [inv, finding, state.decisions, sender, request]);
  const opzeg = useMemo(() => (activeLetter ? draftOpzegbrief(inv, rise, sender, activeLetter) : null), [activeLetter, inv, rise, sender]);
  const generated = opzeg ? opzegbriefText(opzeg) : kit ? kit.message : draftNote(inv, findings, state.decisions, sender);
  const text = edits[key] ?? generated;
  const dirty = edits[key] !== undefined && edits[key] !== generated;

  const [copied, setCopied] = useState<"idle" | "ok" | "fail" | "evidence">("idle");
  const [logged, setLogged] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const inScope = finding ? [finding] : findings;

  // Most mail apps cap the link length, so a long note is trimmed here; "Copy to clipboard" always has the full text.
  const mailto = safeMailto(opzeg?.subject ?? kit?.subject ?? `Invoice ${inv.number}: query about charges`, text);

  async function copyText(value: string, ok: "ok" | "evidence") {
    try {
      await copySensitive(value); // cleared again after 60 s
      setCopied(ok);
    } catch {
      // Fall back to a throwaway textarea holding exactly the requested value (the visible note may hold something else).
      const ta = document.createElement("textarea");
      ta.value = value; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
      document.body.appendChild(ta); ta.select();
      try { setCopied(document.execCommand("copy") ? ok : "fail"); } catch { setCopied("fail"); }
      ta.remove();
    }
  }

  async function addFollowUp() {
    const ics = followUpCalendar({ uid: `followup-${inv.id}-${Date.now()}`, title: `Follow up: ${inv.vendorName} ${activeLetter ? "cancellation" : "invoice query"} (${inv.number})`, description: `Check whether ${inv.vendorName} has replied or refunded. Overbill never sends anything for you.` });
    const name = `overbill-follow-up-${inv.number.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60)}.ics`;
    const shared = await shareFile(new File([ics], name, { type: "text/calendar" }), "Follow-up reminder");
    if (shared === "shared" || shared === "cancelled") return; // phones: the share sheet saves it to Calendar or Files. Unsupported or failed falls back to a download.
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" })); a.download = `overbill-follow-up-${inv.number.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60)}.ics`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  function printPack() {
    if (!finding || !kit) return;
    const url = URL.createObjectURL(new Blob([disputePackHtml(inv, finding, kit, text)], { type: "text/html" }));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function logDisputed() {
    if (logged) return;
    for (const f of inScope) {
      if (D(f.amountAtRisk).isZero()) continue; // nothing to recover: nothing to track
      const existing = state.recovery.find((r) => r.findingId === f.id);
      // "contacted" moves a flagged case to disputed (never backwards) and sets a 7-day follow-up reminder.
      const rec = existing ?? actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: inv.currency, notes: "" });
      actions.recordRecoveryEvent(rec.id, { kind: "contacted", date: today(), text: "Dispute note sent (drafted in Overbill)" });
    }
    celebrate({ kind: "step", message: "Dispute logged" });
    setLogged(true);
    setStep(3);
  }

  const chip = (active: boolean) => cn("inline-flex min-h-10 shrink-0 cursor-pointer items-center rounded-full px-3.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", active ? "bg-primary text-primary-foreground" : "bg-muted text-foreground hover:bg-muted/70");

  return (
    <div>
      <p className="mb-3 rounded-md bg-primary-soft px-3 py-2 text-sm text-primary">Overbill never sends anything. These are automated findings, not confirmed errors. Read and edit the message, check it against your contract, then send it yourself. It is a draft, not legal advice.</p>

      <ol className="mb-4 flex gap-2 text-xs font-medium" aria-label="Steps">{["Check the draft", "Send it", "Done"].map((t, i) => <li key={t} aria-current={step === i + 1 ? "step" : undefined} className={cn("flex-1 rounded-full px-3 py-1.5 text-center", step === i + 1 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{i + 1}. {t}</li>)}</ol>

      {step === 1 && <>
      <Disclosure className="mb-3" title="Escalate or change what you're asking for" subtitle="Optional. The tone is already chosen for you.">
      {findings.length > 1 && (
        <div role="group" aria-label="Which finding" className="mb-3">
          <p className="mb-1.5 text-sm font-medium">Which finding?</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={scope === ALL} onClick={() => { setScope(ALL); setCopied("idle"); setLogged(false); }} className={chip(scope === ALL)}>All in one message ({findings.length})</button>
            {findings.map((f, i) => <button key={f.id} type="button" aria-pressed={scope === f.id} title={f.title} onClick={() => { setScope(f.id); setCopied("idle"); setLogged(false); }} className={cn(chip(scope === f.id), "max-w-full")}><span className="truncate">{i + 1}. {f.title.length > 34 ? `${f.title.slice(0, 33)}…` : f.title}</span></button>)}
          </div>
        </div>
      )}

      {rise && (
        <div role="group" aria-label="Letter type" className="mb-3">
          <p className="mb-1.5 text-sm font-medium">Price went up? You may be able to leave</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!activeLetter} onClick={() => { setLetter(null); setCopied("idle"); }} className={chip(!activeLetter)}>Dispute note</button>
            {(Object.keys(OPZEG_LABEL) as OpzegReason[]).map((r) => <button key={r} type="button" aria-pressed={activeLetter === r} onClick={() => { setLetter(r); setCopied("idle"); }} className={chip(activeLetter === r)}>Opzegbrief: {OPZEG_LABEL[r]}</button>)}
          </div>
          {activeLetter && <p className="mt-2 text-xs text-muted-foreground">Dutch draft. Whether you can cancel without a penalty depends on your contract and sector (telecom, energy, other), so check your terms or ask the Consumentenbond or ACM ConsuWijzer before you send it. Not legal advice.</p>}
        </div>
      )}

      {finding && !activeLetter && (
        <div role="radiogroup" aria-label="What are you asking for?" className="mb-3">
          <p className="mb-1.5 text-sm font-medium">What are you asking for?</p>
          <div className="flex flex-wrap gap-2">
            {availableRequests(finding).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={request === r} onClick={() => { setRequests((m) => ({ ...m, [finding.id]: r })); setCopied("idle"); }} className={chip(request === r)}>{REQUEST_LABEL[r]}</button>
            ))}
          </div>
        </div>
      )}

      </Disclosure>
      <label htmlFor="note-text" className="mb-1.5 block text-sm font-medium">Draft note {dirty && <span className="font-normal text-muted-foreground">· edited</span>}</label>
      <Textarea id="note-text" value={text} onChange={(e) => { setEdits((m) => ({ ...m, [key]: e.target.value })); setCopied("idle"); }} rows={finding ? 13 : 16} className="text-sm leading-relaxed" />
      <div className="mt-2"><UnfilledNotice text={text} /></div>
      {dirty && <button type="button" onClick={() => setEdits((m) => { const { [key]: _drop, ...rest } = m; void _drop; return rest; })} className="mt-1 min-h-9 cursor-pointer text-xs font-medium text-primary hover:underline">Reset to the suggested wording</button>}
      <p role="status" className="mt-2 min-h-5 text-sm">
        {copied === "ok" && <span className="text-ok">Copied to clipboard.</span>}
        {copied === "evidence" && <span className="text-ok">Evidence copied to clipboard.</span>}
        {copied === "fail" && <span className="text-bad">Couldn&apos;t access the clipboard. Select the text and copy it yourself.</span>}
        {logged && <span className="text-ok"> Logged as disputed in Recovery.</span>}
      </p>

      {finding && kit && (
        <Disclosure className="mt-3" title="Details behind this message" subtitle="Invoice, line, calculation and evidence">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
            {kit.invoiceFacts.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="num font-medium">{v}</dd></div>)}
          </dl>

          <h3 className="mt-5 text-sm font-semibold">{kit.lines.length ? "Line" : "Scope"}</h3>
          {kit.lines.length ? (
            <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line text-sm">
              {kit.lines.map((l) => <li key={l.description} className="flex items-start justify-between gap-3 px-3 py-2"><span className="min-w-0">{l.description}{l.kind === "fee" && <span className="ml-1.5 text-xs text-muted-foreground">(fee)</span>}</span><span className="num shrink-0 text-right">{l.quantity} × {l.unitPrice}<span className="block font-medium">{l.total}</span></span></li>)}
            </ul>
          ) : <p className="mt-1 text-sm text-muted-foreground">This finding is about the whole invoice, not one line.</p>}

          <h3 className="mt-5 text-sm font-semibold">The calculation <span className="font-normal text-muted-foreground">· {kit.rule} check</span></h3>
          <dl className="mt-1.5 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line text-sm sm:grid-cols-4">
            {kit.calculation.map(([k, v]) => <div key={k} className="bg-card px-3 py-2"><dt className="text-xs text-muted-foreground">{k}</dt><dd className={cn("num font-semibold", k === "Difference" && "text-primary")}>{v}</dd></div>)}
          </dl>
          <p className="mt-2 text-sm text-muted-foreground">{kit.why}</p>

          <h3 className="mt-5 text-sm font-semibold">Evidence to attach <span className="font-normal text-muted-foreground">· amounts in {inv.currency}</span></h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm">{kit.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
          <p className="mt-3 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground"><strong className="text-foreground">What we can&apos;t be sure about:</strong> {kit.uncertainty}</p>
          <div className="mt-3"><div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => copyText(kitSummaryText(inv, finding, kit), "evidence")}><ClipboardCopy className="size-3.5" aria-hidden />Copy evidence summary</Button><Button size="sm" onClick={printPack}><Printer className="size-3.5" aria-hidden />Print dispute pack</Button></div></div>
        </Disclosure>
      )}

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t bg-popover px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] mt-4 flex flex-wrap justify-end gap-2"><Button onClick={onDone}>Cancel</Button><Button variant="primary" onClick={() => setStep(2)}>Looks good, next</Button></div>
      </>}

      {step === 2 && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Overbill never sends anything for you. Pick how you want to send it. We&apos;ll move this bill to Disputes and remind you in 7 days.</p>
          <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t bg-popover px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-wrap gap-2">
            <a href={mailto} onClick={logDisputed} className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"><MailPlus className="size-4" aria-hidden />Open in Mail</a>
            {canShare && <Button className="min-h-11" onClick={async () => { if (await shareText(kit?.subject ?? `Invoice ${inv.number}`, text) === "shared") logDisputed(); }}><Share2 className="size-4" aria-hidden />Share (Mail, WhatsApp…)</Button>}
            <Button className="min-h-11" onClick={async () => { await copyText(text, "ok"); logDisputed(); }}><ClipboardCopy className="size-4" aria-hidden />Copy</Button>
            <Button className="min-h-11" onClick={() => setStep(1)}>Back</Button>
          </div>
          <p role="status" className="min-h-5 text-sm text-bad">{copied === "fail" && "Couldn't access the clipboard. Go back, select the text and copy it yourself."}</p>
        </div>
      )}

      {step === 3 && (
        <div role="status" className="space-y-3">
          <p className="flex items-center gap-2 text-base font-semibold text-ok"><Check className="size-5" aria-hidden />{inScope.some((f) => !D(f.amountAtRisk).isZero()) ? "Done. This bill is now in Disputes." : "Done. No amount is at stake, so nothing was added to Disputes."}</p>
          <p className="text-sm text-muted-foreground">We&apos;ll remind you in 7 days if the vendor hasn&apos;t replied.</p>
          <div className="flex flex-wrap gap-2"><a href="/recovery" className="inline-flex h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">View Disputes</a><Button className="min-h-11" onClick={addFollowUp}><CalendarPlus className="size-4" aria-hidden />Add to calendar (14 days)</Button><Button className="min-h-11" onClick={onDone}>Close</Button></div>
        </div>
      )}
    </div>
  );
}
