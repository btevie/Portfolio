"use client";
import { copySensitive } from "@/lib/clipboard";
import { useAudited } from "@/lib/data/hooks";
import { Owl } from "@/components/ui/owl";
import { senderName } from "@/lib/sender";
import { CaseClockPanel } from "@/components/parity/case-clock-panel";
import { CaseProgress } from "@/components/insights/case-progress";
import { ToneExport } from "@/components/quant/tone-export";
import { ShareProof } from "@/components/odds/share-proof";
import { SelectMenu } from "@/components/ui/select-menu";
import Link from "next/link";
import { useState } from "react";
import { motion } from "framer-motion";
import { Banknote, CalendarClock, Handshake, MessageSquareReply, Scale, Send, StickyNote, Ticket } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { actions, useAppState } from "@/lib/data/store";
import { fmtDate, STATUS_LABEL } from "@/lib/format";
import { caseAging, caseFigures, MILESTONES, nextAction, suggestedUpdate, type EventInput, formalNoticeOn } from "@/lib/recovery";
import type { RecoveryEvent, RecoveryRecord } from "@/lib/types";
import { SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { amountOrRaw, localISODate } from "@/lib/parse-guards";
import { readReply } from "@/lib/reply-coach";
import { SettlementPanel } from "@/components/domain/settlement-panel";
import { CaseProofs } from "@/components/case-proofs";
import { OutcomePanel } from "@/components/dispute-outcome-panel";
import { bodyFor } from "@/lib/escalation";
import { disputeAging, STAGE_LABEL } from "@/lib/dispute-aging";
import { Button, Disclosure, Field, fieldClass, Pill } from "@/components/ui";
import { caseFileText } from "@/lib/case-file";
import { allCreditPositions } from "@/lib/credits";
import { downloadBlob } from "@/lib/download";
import { LoopSteps } from "@/components/loop-steps";
import { loopStage } from "@/lib/loop";
import { findingHref } from "@/lib/private-ref";
import { vendorHref } from "@/lib/private-ref";

type Kind = "contacted" | "reply" | "counter" | "promise" | "applied" | "received";
const KINDS: { id: Kind; label: string; icon: typeof Send }[] = [
  { id: "contacted", label: "I contacted them", icon: Send },
  { id: "reply", label: "They replied", icon: MessageSquareReply },
  { id: "counter", label: "Counter-offer", icon: Scale },
  { id: "promise", label: "They promised money", icon: Handshake },
  { id: "applied", label: "Credit applied", icon: Ticket },
  { id: "received", label: "Money received", icon: Banknote },
];
const EVENT_LABEL: Record<RecoveryEvent["kind"], string> = {
  opened: "Opened", note: "Note", status: "Status", disputed: "You contacted the vendor", vendor_response: "Vendor replied", counter_offer: "Vendor counter-offer", credit_issued: "Vendor promised a refund or credit",
  applied: "Credit applied to your account", received: "Money received", correction: "Correction", next_step: "Next step", deadline: "Deadline", edit: "Edited", closed: "Closed", reopened: "Reopened",
};
const TONE: Record<string, "ok" | "warn" | "info" | "neutral"> = { recovered: "ok", credit_issued: "ok", dismissed: "neutral", flagged: "warn" };

/** One suggested letter per case, for the rung the recorded dates put it on. */
/** A copy button that says whether it worked. */
function CopyText({ text, children, className, variant }: { text: string; children: string; className?: string; variant?: "secondary" }) {
  const [said, setSaid] = useState("");
  return <><Button size="sm" variant={variant} className={className} onClick={() => { void copySensitive(text).then(() => setSaid("Copied"), () => setSaid("Could not copy")); }}>{children}</Button><span role="status" className="ml-2 text-xs text-muted-foreground">{said}</span></>;
}

function NextLetter({ r, sender }: { r: RecoveryRecord; sender: string }) {
  const app = useAppState();
  const [noticeDate, setNoticeDate] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const ag = disputeAging(r, today(), { invoice: app.invoices.find((i) => i.id === r.invoiceId), sender });
  if (!ag) return null;
  const tone = ag.tone === "bad" ? "bg-bad-bg text-bad ring-bad-line" : ag.tone === "warn" ? "bg-warn-bg text-warn ring-warn-line" : "bg-ok-bg text-ok ring-ok-line";
  const notice = formalNoticeOn(r);
  const promised = r.status === "credit_issued";
  const body = ag.template.route === "ombudsman" ? bodyFor(r.vendorName, r.title) : null;
  const line = promised ? "The vendor has promised a refund. No escalation is needed; record the money when it arrives."
    : ag.replied && ag.stage !== "initial" ? "The vendor has replied. Read and record it before you escalate."
    : ag.nextIn !== null && ag.nextIn > 0 ? `Next step, ${STAGE_LABEL[ag.stage === "initial" ? "formal_demand" : "chargeback_ombudsman"].toLowerCase()}, opens in ${ag.nextIn} day${ag.nextIn === 1 ? "" : "s"}.`
    : ag.sentOn ? `Recommended now: ${STAGE_LABEL[ag.stage].toLowerCase()}.` : "Record the date you first contacted them to start the clock.";
  return (
    <section aria-label="Next letter" className="rounded-xl border border-line bg-card p-3 text-sm">
      <p><span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${tone}`}>{ag.badge}</span></p>
      <p className="mt-2 text-muted-foreground">{line}</p>
      {!promised && <>
        {body && <p className="mt-1"><a href={body.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{body.name}</a></p>}
        <CopyText className="mt-2" text={`To: ${ag.template.to}\nSubject: ${ag.template.subject}\n\n${ag.template.body}`}>{`Copy the ${STAGE_LABEL[ag.stage].toLowerCase()} letter`}</CopyText>
        {ag.template.notes.map((n) => <p key={n} className="mt-1 text-xs text-muted-foreground">{n}</p>)}
        {ag.stage !== "initial" && (notice ? <p className="mt-2 text-xs text-muted-foreground">Formal notice recorded as sent on {fmtDate(notice)}.</p> : noticeDate === null
          ? <Button size="sm" variant="secondary" className="mt-2" onClick={() => setNoticeDate(today())}>I sent the formal notice</Button>
          : <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-xs text-muted-foreground">Date you sent the notice<input type="date" max={today()} className={fieldClass} value={noticeDate} onChange={(e) => setNoticeDate(e.target.value)} /></label>
              <Button size="sm" variant="primary" onClick={() => { const error = actions.recordRecoveryEvent(r.id, { kind: "contacted", date: noticeDate, formal: true, text: "Formal notice sent" }); setProblem(error ?? ""); if (!error) setNoticeDate(null); }}>Record</Button>
            </div>)}
        <p role="status" className="text-xs text-bad">{problem}</p>
      </>}
    </section>
  );
}

function ReplyCoach({ r, sender }: { r: RecoveryRecord; sender: string }) {
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const reading = text.trim() ? readReply(text, r, sender) : null;
  return (
    <section aria-label="Vendor reply helper" className="rounded-xl border border-line bg-card p-3 text-sm">
      <label htmlFor={`reply-${r.id}`} className="font-semibold">Got a reply? Paste it here</label>
      <Textarea id={`reply-${r.id}`} rows={3} value={text} maxLength={5000} onChange={(e) => setText(e.target.value)} className="mt-1.5" placeholder="Paste the vendor's email. It stays on this device." />
      {reading && (
        <div role="status" className="mt-2">
          <p className="font-medium">{reading.label}</p>
          <p className="text-muted-foreground">{reading.advice}</p>
          <Button size="sm" variant="primary" className="mt-2 mr-2" onClick={() => { const error = actions.recordRecoveryEvent(r.id, { kind: "reply", date: today(), text: text.trim().slice(0, 1000) }); if (error) setNote(error); else { setNote(text.trim().length > 1000 ? "Saved the first 1,000 characters to the timeline." : "Saved to the timeline."); setText(""); } }}>Save this reply</Button>
          {reading.draft && <CopyText className="mt-2" text={`Subject: ${reading.draft.subject}\n\n${reading.draft.body}`}>Copy suggested reply</CopyText>}
        </div>
      )}
      <p role="status" className="mt-1 text-xs text-muted-foreground">{note}</p>
    </section>
  );
}

/** The money-back note sits above the form that was just used, so bring it (and the next case) into view. Defined once, so it runs only when the note appears. */
const reveal = (el: HTMLElement | null) => { el?.scrollIntoView({ block: "nearest" }); };

export function CaseDetail({ r, onNext }: { r: RecoveryRecord; /** Opens another case, so a finished one leads on to the next. */ onNext?: (id: string) => void }) {
  const app = useAppState();
  const { audits } = useAudited();
  const userName = senderName(app.user);
  const vendorExists = app.vendors.some((v) => v.id === r.vendorId); // removing sample data can leave a case whose vendor page no longer exists
  const f = caseFigures(r);
  const act = nextAction(r, today());
  const fmt = (d: { toFixed(n: number): string }) => formatMoney(d.toFixed(2), r.currency);
  const [picked, setKind] = useState<Kind | null | undefined>(undefined); // undefined: nothing chosen yet, so the usual next update is pre-selected
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const events = [...(r.events ?? [])].reverse();
  const done = r.status === "recovered" || r.status === "dismissed";
  const next = app.recovery.find((x) => x.id !== r.id && x.status !== "recovered" && x.status !== "dismissed");
  const suggested = suggestedUpdate(r.status, !!f.promised);
  const availableKinds = r.status === "credit_issued"
    ? KINDS // a late promise still needs "I chased them" and "they replied": those entries keep the promised and received totals as they are
    : r.status === "recovered"
      ? (f.outstanding.gt(0) ? KINDS.filter((k) => k.id === "applied" || k.id === "received") : [])
      : KINDS;
  const kind: Kind | null = picked !== undefined ? picked : suggested && availableKinds.some((k) => k.id === suggested) ? suggested : null;

  return (
    <>
      <SheetHeader className="shrink-0 border-b p-5 pt-[max(1.25rem,env(safe-area-inset-top))] pr-12">
        <Pill tone={TONE[r.status] ?? "info"} className="w-fit">{STATUS_LABEL[r.status]}</Pill>
        <SheetTitle className="text-base leading-snug">{r.title}</SheetTitle>
        <SheetDescription>
          {r.vendorId && vendorExists ? <Link href={vendorHref(r.vendorId)} className="text-primary hover:underline">{r.vendorName}</Link> : r.vendorName}
          {r.invoiceId && <>, <Link href={r.findingId ? findingHref(r.invoiceId, r.findingId) : `/invoices/${r.invoiceId}`} className="text-primary hover:underline">View invoice and finding</Link></>}
          {!r.invoiceId && <>, Added by hand, not linked to a finding</>}
        </SheetDescription>
      </SheetHeader>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <CaseProgress r={r} replyAfterDays={app.settings.reminders.replyAfterDays} />
        {r.status === "recovered" && f.outstanding.lte(0) && (
          <motion.p ref={reveal} role="status" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex scroll-mt-24 items-center gap-3 rounded-xl bg-ok-bg px-4 py-3 text-sm font-semibold text-ok ring-1 ring-ok-line"><Owl size={40} mood="win" /><span><span className="num">{fmt(f.resolved)}</span> back · case closed<span className="block text-xs font-normal">Recorded by you as returned. Listed under Resolved.</span></span></motion.p>
        )}
        {r.status === "recovered" && f.outstanding.lte(0) && (next && onNext
          ? <Button variant="primary" className="h-auto min-h-11 w-full py-2 whitespace-normal" onClick={() => onNext(next.id)}>Next case: {next.vendorName}, {formatMoney(next.amount, next.currency)}</Button>
          : !next && <p className="text-sm text-muted-foreground">No other cases are open.</p>)}
        <NextLetter r={r} sender={userName} />
        <LoopSteps stage={loopStage(r)} showCount />
        <CaseClockPanel r={r} />
        {r.status !== "recovered" && r.status !== "dismissed" && <ReplyCoach r={r} sender={userName} />}
        <CaseProofs r={r} />
        <OutcomePanel key={`o-${r.id}-${r.events?.length ?? 0}`} r={r} />
        {r.status !== "recovered" && r.status !== "dismissed" && <SettlementPanel key={`${r.id}-${r.events?.length ?? 0}`} r={r} />}
        {(() => {
          const a = caseAging(r, today());
          return (
            <section aria-label="Progress" className="text-xs">
              <ol className="flex flex-wrap gap-1.5">{MILESTONES.map((m) => <li key={m.id} aria-current={m.id === a.milestone ? "step" : undefined} className={`rounded-full px-2.5 py-1 ring-1 ring-line ${m.id === a.milestone ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground"}`}>{m.label}</li>)}</ol>
              <p className="mt-2 text-muted-foreground">Open {a.daysOpen} day{a.daysOpen === 1 ? "" : "s"} (since {fmtDate(a.since)}){done ? "" : a.contacted ? `. Last contact ${a.daysQuiet === 0 ? "today" : `${a.daysQuiet} day${a.daysQuiet === 1 ? "" : "s"} ago`}` : ". No contact recorded yet"}</p>
            </section>
          );
        })()}
        <section aria-label="Amounts">
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <Figure label="Claimed" hint="What you say is owed" value={fmt(f.claimed)} />
            <Figure label="Promised" hint="What the vendor agreed to" value={f.promised ? fmt(f.promised) : "Nothing yet"} />
            <Figure label="Credit applied" hint="On your account, you reported" value={fmt(f.applied)} tone={f.applied.gt(0) ? "ok" : undefined} />
            <Figure label="Refund received" hint={f.legacy ? "Marked recovered before amounts were tracked" : "In your bank, you reported"} value={fmt(f.received)} tone={f.received.gt(0) ? "ok" : undefined} />
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">Still to come: <span className="num font-medium text-foreground">{fmt(f.outstanding)}</span>. These are your own records; Overbill cannot see vendor or bank accounts, so nothing here is independently verified.</p>
        </section>

        {r.status !== "dismissed" && (f.applied.gt(0) || f.received.gt(0)) && <CorrectionForm key={`${r.id}-${r.events?.length ?? 0}`} r={r} />}

        {r.sentMessage && <Disclosure title="Message you sent" subtitle="As it was when you recorded it"><p className="text-sm break-words whitespace-pre-wrap">{r.sentMessage}</p></Disclosure>}
        <Button onClick={() => downloadBlob(caseFileText(r, app.invoices.find((i) => i.id === r.invoiceId), audits[r.invoiceId ?? ""]?.findings.find((x) => x.id === r.findingId), allCreditPositions(app).filter((p) => r.invoiceId && p.related?.id === r.invoiceId && !p.credit.voided)), "overbill-case.txt", "text/plain")}>Download case evidence</Button>
        {!done && <Disclosure title="Other wordings" subtitle="The same ask in another tone"><ToneExport r={r} sender={userName} /></Disclosure>}
        <ShareProof r={r} />
        {act && (
          <section aria-label="Next action" className={`rounded-xl border p-3.5 ${act.tone === "bad" ? "border-bad/40 bg-bad-bg" : "bg-muted/40"}`}>
            <p className="flex items-center gap-2 text-xs font-semibold text-muted-foreground"><CalendarClock className="size-3.5" aria-hidden />Next action{act.overdueDays > 0 && <span className="text-bad">({act.overdueDays} day{act.overdueDays === 1 ? "" : "s"} overdue)</span>}</p>
            <p className="mt-1 text-sm font-medium">{act.label}</p>
            {!done && (
              <div className="mt-3 flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <label htmlFor={`fu-${r.id}`} className="mb-1 block text-xs text-muted-foreground">Follow-up date</label>
                  <input id={`fu-${r.id}`} type="date" className={fieldClass} value={r.followUpDate ?? ""} onChange={(e) => actions.setRecoveryFollowUp(r.id, e.target.value || undefined)} />
                </div>
              </div>
            )}
          </section>
        )}

        {r.status !== "dismissed" && availableKinds.length > 0 && (
          <section aria-label="Record an update">
            <h3 className="mb-2 text-sm font-semibold">Record an update</h3>
            <div role="group" aria-label="What happened" className="grid grid-cols-2 gap-2">
              {availableKinds.map((k) => (
                <Button key={k.id} size="sm" variant={kind === k.id ? "primary" : "secondary"} aria-pressed={kind === k.id} className="h-auto min-h-12 min-w-0 justify-start py-2 text-left leading-tight whitespace-normal" onClick={() => setKind(kind === k.id ? null : k.id)}>
                  <k.icon className="size-4" aria-hidden />{k.label}
                </Button>
              ))}
            </div>
            {kind && availableKinds.some((k) => k.id === kind) && <EventForm key={`${r.id}-${kind}-${r.updatedAt}-${r.events?.length ?? 0}`} r={r} kind={kind} outstanding={f.outstanding.toFixed(2)} onSaved={() => setKind(null)} />}
          </section>
        )}

        <section aria-label="Timeline">
          <h3 className="mb-2 text-sm font-semibold">Timeline</h3>
          {r.status !== "dismissed" && <NoteForm id={r.id} />}
          {events.length === 0 && !r.notes ? <p className="text-sm text-muted-foreground">Nothing recorded yet. Record when you contact the vendor and what they say.</p> : (
            <ol className="relative space-y-4 border-l border-line pl-4">
              {events.map((e) => (
                <li key={e.id} className="relative">
                  <span aria-hidden className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-card bg-primary" />
                  <p className="text-sm font-medium">{e.formal ? "You sent a formal notice" : EVENT_LABEL[e.kind]}{e.amount && <span className="num ml-2 font-semibold text-ok">{formatMoney(e.amount, r.currency)}</span>}</p>
                  <p className="text-xs text-muted-foreground">{fmtDate(e.date ?? localISODate(new Date(e.at)))}{!e.date && !Number.isNaN(Date.parse(e.at)) ? `, ${new Date(e.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}{e.kind === "credit_issued" && e.date ? " (expected)" : ""}{e.reference ? `, Ref ${e.reference}` : ""}</p>
                  {e.text && e.kind !== "status" && <p className="mt-1 text-sm break-words whitespace-pre-wrap">{e.text}</p>}
                  {e.kind === "status" && <p className="mt-0.5 text-xs text-muted-foreground">{e.text}</p>}
                </li>
              ))}
              {r.notes && (
                <li className="relative">
                  <span aria-hidden className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-card bg-muted-foreground" />
                  <p className="text-sm font-medium">Earlier note</p>
                  <p className="text-xs text-muted-foreground">Opened {fmtDate(r.createdAt)}</p>
                </li>
              )}
            </ol>
          )}
        </section>

        <p className="text-xs text-muted-foreground">Case stages update from what you record. A promise is not money received; record the application or refund only after you confirm it.</p>
        <div>
          <label htmlFor={`notes-${r.id}`} className="mb-1.5 block text-sm font-medium">Notes</label>
          <Textarea id={`notes-${r.id}`} maxLength={5000} rows={4} value={draft ?? r.notes} placeholder="Who you contacted, what they said…"
            onChange={(e) => { setDraft(e.target.value); setSaved(false); }}
            onBlur={() => { if (draft !== null && draft !== r.notes) { actions.updateRecovery(r.id, { notes: draft }); setSaved(true); } setDraft(null); }} />
          <p role="status" className="mt-1 h-4 text-xs text-ok">{saved ? "Notes saved" : ""}</p>
        </div>
        {r.status !== "dismissed" && r.status !== "recovered" && r.status !== "credit_issued" && !f.promised && f.resolved.isZero() && <Button onClick={() => actions.updateRecovery(r.id, { status: "dismissed" })}>It was fine, dismiss</Button>}
      </div>
    </>
  );
}

function NoteForm({ id }: { id: string }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  return (
    <form className="mb-3" onSubmit={(e) => { e.preventDefault(); const err = actions.recordRecoveryEvent(id, { kind: "note", text }); setError(err ?? ""); if (!err) setText(""); }}>
      <label htmlFor={`tl-note-${id}`} className="sr-only">Add a timeline note</label>
      <Textarea id={`tl-note-${id}`} rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a timestamped note" />
      {error && <p role="alert" className="mt-1 text-sm text-bad">{error}</p>}
      <div className="mt-1.5 flex justify-end"><Button size="sm" type="submit" disabled={!text.trim()}>Add note</Button></div>
    </form>
  );
}

function Figure({ label, hint, value, tone }: { label: string; hint: string; value: string; tone?: "ok" }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className={`num mt-0.5 text-base font-semibold ${tone === "ok" ? "text-ok" : ""}`}>{value}</dd>
      <dd className="mt-0.5 text-xs leading-tight text-muted-foreground">{hint}</dd>
    </div>
  );
}

/** Calendar days after an ISO date, kept in UTC so a daylight-saving change cannot move it. */
function plusDays(d: string, n: number): string { return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10); }

function EventForm({ r, kind, outstanding, onSaved }: { r: RecoveryRecord; kind: Kind; outstanding: string; onSaved: () => void }) {
  const [date, setDate] = useState(kind === "promise" ? "" : today());
  const [text, setText] = useState("");
  const [amount, setAmount] = useState(kind === "promise" && r.confirmedAmount ? r.confirmedAmount : outstanding === "0.00" ? "" : outstanding);
  const [reference, setReference] = useState("");
  const [follow, setFollow] = useState(kind === "contacted" ? plusDays(today(), 7) : ""); // the usual wait before chasing; change or clear it
  const [error, setError] = useState("");
  const money = kind === "counter" || kind === "promise" || kind === "applied" || kind === "received";
  const textLabel = kind === "contacted" ? "How and what you asked (optional)" : kind === "reply" ? "What the vendor said" : "Details (optional)";
  const dateLabel = kind === "promise" ? "Expected date (optional)" : kind === "contacted" ? "Date you contacted them" : kind === "reply" ? "Date they replied" : kind === "counter" ? "Date of their offer" : kind === "applied" ? "Date applied" : "Date received";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input: EventInput =
      kind === "contacted" ? { kind, date, text, followUpDate: follow || undefined }
      : kind === "reply" ? { kind, date, text, followUpDate: follow || undefined }
      : kind === "counter" ? { kind, date, amount: amountOrRaw(amount), text, followUpDate: follow || undefined }
      : kind === "promise" ? { kind, amount: amountOrRaw(amount), date: date || undefined, text, reference }
      : { kind, date, amount: amountOrRaw(amount), text, reference };
    const err = actions.recordRecoveryEvent(r.id, input);
    if (err) setError(err); else onSaved();
  }
  return (
    <form onSubmit={submit} className="mt-3 space-y-3 rounded-xl border bg-muted/30 p-3.5">
      {money && <Field label={`Amount (${r.currency})${kind === "promise" ? ": total the vendor agreed to" : ""}`} htmlFor={`ev-amt-${kind}`}><input id={`ev-amt-${kind}`} inputMode="decimal" className={fieldClass} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>}
      <Field label={dateLabel} htmlFor={`ev-date-${kind}`}><input id={`ev-date-${kind}`} type="date" className={fieldClass} value={date} max={kind === "promise" ? undefined : today()} onChange={(e) => setDate(e.target.value)} /></Field>
      {(kind === "promise" || kind === "applied" || kind === "received") && <Field label="Reference (optional): credit note, refund id, ticket" htmlFor={`ev-ref-${kind}`}><input id={`ev-ref-${kind}`} className={fieldClass} value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} /></Field>}
      <Field label={textLabel} htmlFor={`ev-text-${kind}`}><Textarea id={`ev-text-${kind}`} rows={3} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} /></Field>
      {(kind === "contacted" || kind === "reply" || kind === "counter") && <Field label={kind === "contacted" ? "Follow up on (7 days later, change or clear it)" : "Follow up on (optional)"} htmlFor={`ev-fu-${kind}`}><input id={`ev-fu-${kind}`} type="date" className={fieldClass} value={follow} onChange={(e) => setFollow(e.target.value)} /></Field>}
      {error && <motion.p role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-sm text-bad">{error}</motion.p>}
      <div className="flex justify-end gap-2"><Button onClick={onSaved}>Cancel</Button><Button variant="primary" onClick={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}>Save to timeline</Button></div>
      <p className="text-xs text-muted-foreground"><StickyNote className="mr-1 inline size-3" aria-hidden />Saved on this device only, as your own record.</p>
    </form>
  );
}

/** Fixes a mistaken "applied" or "received" total. The earlier entry stays in the timeline and the correction is added next to it. */
function CorrectionForm({ r }: { r: RecoveryRecord }) {
  const f = caseFigures(r);
  const fields = [...(f.received.gt(0) ? [{ id: "received" as const, label: "Refund received", now: f.received }] : []), ...(f.applied.gt(0) ? [{ id: "applied" as const, label: "Credit applied", now: f.applied }] : [])];
  const [field, setField] = useState<"applied" | "received">(fields[0]?.id ?? "received");
  const current = fields.find((x) => x.id === field) ?? fields[0];
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  if (!current) return null;
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const err = actions.recordRecoveryEvent(r.id, { kind: "correct", field, amount: amountOrRaw(amount), text: reason });
    if (err) setError(err); else { setAmount(""); setReason(""); setError(""); }
  }
  return (
    <details className="rounded-xl border bg-card px-3.5 py-2.5">
      <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-medium">Entered the wrong amount? Correct it</summary>
      <form onSubmit={submit} className="mt-2 space-y-3 pb-2">
        <p className="text-xs text-muted-foreground">The original entry stays in the timeline and your correction is added beside it. If this reopens the case, it moves back to waiting for the rest.</p>
        {fields.length > 1 && (
          <Field label="Which amount" htmlFor={`fix-which-${r.id}`}>
            <SelectMenu id={`fix-which-${r.id}`} label="Which amount" value={field} onChange={(v) => setField(v as "applied" | "received")} options={fields.map((x) => ({ value: x.id, label: `${x.label} (now ${formatMoney(x.now.toFixed(2), r.currency)})` }))} />
          </Field>
        )}
        <Field label={`Correct total for ${current.label.toLowerCase()} (${r.currency}), currently ${formatMoney(current.now.toFixed(2), r.currency)}`} htmlFor={`fix-amt-${r.id}`}><input id={`fix-amt-${r.id}`} inputMode="decimal" className={fieldClass} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 10.00" /></Field>
        <Field label="What was wrong" htmlFor={`fix-why-${r.id}`}><Textarea id={`fix-why-${r.id}`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I typed 100 instead of 10" /></Field>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
        <div className="flex justify-end"><Button type="button" variant="primary" disabled={!amount.trim() || !reason.trim()} onClick={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}>Save correction</Button></div>
      </form>
    </details>
  );
}
