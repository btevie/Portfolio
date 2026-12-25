"use client";
import { caseFigures } from "@/lib/recovery";
import { Owl } from "@/components/ui/owl";
import { senderName } from "@/lib/sender";

import { downloadBlob, openBlobInTab } from "@/lib/download";
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { copySensitive } from "@/lib/clipboard";
import Link from "next/link";
import { MoreOptions } from "@/components/more-options";
import { CalendarPlus, Check, ClipboardCopy, Lock, Share2, MailPlus, Printer } from "lucide-react";
import { storedLicenseKey, useCan } from "@/lib/license-store";
import { matcher, maskText, privateTerms } from "@/lib/redact";
import { isMedicalPack, termsInPack } from "@/lib/pack-privacy";
import { VendorContact } from "@/components/vendor-contact";
import { VendorMemoryLines } from "@/components/vendor-memory";
import { chaseAfterDays, ordinal, timesFlagged, vendorMemory } from "@/lib/vendor-memory";
import { UpgradeCard } from "@/components/upgrade";
import { celebrate } from "@/lib/celebrate";
import { D, formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { invoiceExposure, today } from "@/lib/data/selectors";
import { draftNote } from "@/lib/dispute";
import { draftNoteNl, looksDutch } from "@/lib/dispute-nl";
import { track } from "@/lib/funnel";
import { followUpCalendar } from "@/lib/calendar";
import { plainText } from "@/lib/plain-text";
import { shareFile, shareText, useCanShare } from "@/lib/share";
import { draftOpzegbrief, isPriceRise, OPZEG_LABEL, opzegbriefText, type OpzegReason } from "@/lib/opzegbrief";
import { buildBundleManifest } from "@/security/manifest";
import { attachedProofs } from "@/lib/case-proofs";
import { gateFor, GATE_LABEL, MIN_REASON, type GateItem } from "@/lib/ap/export-gates";
import { CiteChips } from "@/components/citations";
import { applyPhrases, useWorkspace } from "@/lib/workspace";
import { draftWarning } from "@/lib/grounding/draft-verifier";
import { availableRequests, buildDisputeKit, defaultRequest, disputePackHtml, draftChecker, disputeGate, kitSummaryText, REQUEST_LABEL, safeMailto, TONE_LABEL, type DisputeRequest, type DisputeTone } from "@/lib/dispute-kit";
import { cn } from "@/lib/cn";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Textarea } from "@/components/ui/textarea";
import { unfilledBlanks } from "@/components/unfilled";
import { applyFills, STAGES, stageLetter, type DisputeStage } from "@/lib/dispute-stages";
import { Button, Disclosure, SPRING } from "@/components/ui";
import { ContinueFromData } from "@/components/continue-on";
import { useStill } from "@/lib/use-still";

const ALL = "all";

/**
 * Dispute kit for an invoice: pick a finding (or all of them), pick what you are asking for, then edit and copy the message.
 * Overbill never sends anything. Every finding is an unconfirmed anomaly until the user confirms it.
 */
export function DisputeKitEditor({ inv, findings, onDone }: { inv: Invoice; findings: AuditFinding[]; onDone: () => void }) {
  const canShare = useCanShare();
  const canSend = useCan("dispute-send");
  const canPack = useCan("dispute-pack");
  const { state, audits } = useAudited();
  const sender = senderName(state.user);
  const [scope, setScope] = useState<string>(findings.length === 1 ? findings[0].id : ALL);
  const [stage, setStage] = useState<DisputeStage>("day0");
  // What the user typed into the [blank] chips; applied to every stage so an account number is typed once.
  const [fills, setFills] = useState<Record<string, string>>({});
  const finding = findings.find((f) => f.id === scope);
  const [tone, setTone] = useState<DisputeTone>("friendly");
  const [lang, setLang] = useState<"en" | "nl">(() => (looksDutch(inv) ? "nl" : "en"));
  const [hideNames, setHideNames] = useState(false); // the printed pack can have names and numbers masked
  const [requests, setRequests] = useState<Record<string, DisputeRequest>>({});
  const request: DisputeRequest = finding ? (requests[finding.id] && availableRequests(finding).includes(requests[finding.id]) ? requests[finding.id] : defaultRequest(finding)) : "explain";
  // Edits are remembered per finding and per ask, so switching around never throws away what you typed.
  const [edits, setEdits] = useState<Record<string, string>>({});
  // Price went up: offer the Dutch penalty-free cancellation letter (opzegbrief) next to the dispute note.
  const rise = stage === "day0" ? (finding ? [finding] : findings).find(isPriceRise) : undefined;
  const [letter, setLetter] = useState<OpzegReason | null>(null);
  const activeLetter = rise ? letter : null;
  const key = `${stage}|${activeLetter ? `opzeg|${activeLetter}` : `${scope}|${finding ? `${request}|` : ""}${tone}`}|${lang}`;
  // A later letter covers everything selected: with "All", one claim that lists each charge, with overlaps counted once.
  const stageClaim = useMemo(() => {
    if (finding) return finding;
    const owed = findings.filter((f) => !D(f.amountAtRisk).isZero());
    if (owed.length < 2) return owed[0] ?? findings[0];
    return { ...owed[0], title: `${owed.length} charges on invoice ${inv.number}: ${owed.map((f) => `${f.title} (${formatMoney(f.amountAtRisk, inv.currency)})`).join("; ")}`, amountAtRisk: invoiceExposure(owed, inv.total).toFixed(2) };
  }, [finding, findings, inv]);
  const later = useMemo(() => {
    if (stage === "day0" || !stageClaim) return null;
    const ids = new Set((finding ? [finding] : findings).map((f) => f.id));
    const cases = state.recovery.filter((r) => r.findingId && ids.has(r.findingId));
    const logged = cases.find((r) => (r.events ?? []).some((e) => e.kind === "disputed")) ?? cases[0];
    // What already came back on any of these cases comes off what the letter asks for.
    const returned = cases.reduce((sum, r) => sum.plus(caseFigures(r).resolved), D(0));
    return stageLetter(stage, inv, stageClaim, sender, logged && { ...logged, title: stageClaim.title, amount: stageClaim.amountAtRisk, appliedAmount: "0.00", recoveredAmount: returned.toFixed(2) });
  }, [stage, inv, stageClaim, finding, findings, sender, state.recovery]);
  const ws = useWorkspace();
  const kit = useMemo(() => (finding ? buildDisputeKit(inv, finding, state.decisions[finding.id], sender, request, { tone, sepa: true, cite: { contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), invoices: state.invoices } }) : null), [inv, finding, state.decisions, state.contractRates, state.vendors, state.invoices, sender, request, tone]);
  const opzeg = useMemo(() => (activeLetter ? draftOpzegbrief(inv, rise, sender, activeLetter) : null), [activeLetter, inv, rise, sender]);
  const generated = later ? later.body : opzeg ? opzegbriefText(opzeg) : lang === "nl" ? draftNoteNl(inv, finding ? [finding] : findings, state.decisions, sender, tone, finding ? request : undefined) : kit ? applyPhrases(kit.message, ws) : draftNote(inv, findings, state.decisions, sender, tone);
  const text = applyFills(edits[key] ?? generated, fills);
  const dirty = edits[key] !== undefined && edits[key] !== generated;
  // Every amount, date and code in the note must be on the bill or in the checks. The person is told, and decides; nothing is changed for them.
  const check = useMemo(() => (finding && kit && !later && !opzeg ? draftChecker(inv, finding, kit, { contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), invoices: state.invoices }) : null), [finding, kit, later, opzeg, inv, state.contractRates, state.vendors, state.invoices]);
  // Figures the person says are theirs (an own reference, a bank number) stop being flagged for this draft, so the warning stays rare enough to be believed.
  const [ownFigures, setOwnFigures] = useState<ReadonlySet<string>>(new Set());
  const figureCheck = useMemo(() => (check ? check(text, ownFigures) : null), [check, text, ownFigures]);
  const figureNote = figureCheck && !figureCheck.ok ? draftWarning(figureCheck) : null;

  // The same note held to the ledger too: a claim your own records contradict (unpaid when it is paid, a credit that is not there) is stopped until you have looked at it.
  const gate = useMemo(() => (finding && kit && !later && !opzeg ? disputeGate(inv, finding, kit, text, state, { contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), invoices: state.invoices }) : null), [finding, kit, later, opzeg, inv, text, state]);
  const [ackText, setAckText] = useState<string | null>(null);
  const held = !!gate && !gate.allowed && ackText !== text;
  const [copied, setCopied] = useState<"idle" | "ok" | "fail" | "evidence">("idle");
  const [logged, setLogged] = useState(false);
  // Copying or opening a mail app is not sending: the case is recorded only once the person says they sent it, with the date.
  const [asking, setAsking] = useState<{ text: string; date: string } | null>(null);
  const [logProblem, setLogProblem] = useState("");
  const [armCancel, setArmCancel] = useState(false); // a second tap is needed before edited wording is thrown away
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const inScope = finding ? [finding] : findings;
  const memory = vendorMemory(state, audits, inv.vendorId);
  const nth = finding ? timesFlagged(state, audits, inv.vendorId, finding.ruleId, inv.date) : 0;
  const chaseDays = chaseAfterDays(memory.reply);

  // Most mail apps cap the link length, so a long note is trimmed here; "Copy to clipboard" always has the full text.
  const [to, setTo] = useState("");
  const mailto = safeMailto(later?.subject ?? opzeg?.subject ?? kit?.subject ?? `Invoice ${inv.number}: query about charges`, text, undefined, to);

  async function copyText(value: string, ok: "ok" | "evidence"): Promise<boolean> {
    try {
      value = plainText(value);
      await copySensitive(value); // cleared again after 60 s
      if (ok === "ok") track("copied_note");
      setCopied(ok);
      return true;
    } catch {
      // Fall back to a throwaway textarea holding exactly the requested value (the visible note may hold something else).
      const ta = document.createElement("textarea");
      ta.value = value; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
      document.body.appendChild(ta); ta.select();
      let done = false;
      try { done = document.execCommand("copy"); } catch { done = false; }
      if (done && ok === "ok") track("copied_note");
      setCopied(done ? ok : "fail");
      ta.remove();
      return done;
    }
  }

  async function addFollowUp() {
    const ics = followUpCalendar({ days: chaseDays ?? 7, uid: `followup-${inv.id}-${Date.now()}`, title: `Follow up: ${inv.vendorName} ${activeLetter ? "cancellation" : "invoice query"} (${inv.number})`, description: `Check whether ${inv.vendorName} has replied or refunded. Overbill never sends anything for you.` });
    const name = `overbill-follow-up-${inv.number.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 60)}.ics`;
    const shared = await shareFile(new File([ics], name, { type: "text/calendar" }), "Follow-up reminder");
    if (shared === "shared" || shared === "cancelled") return; // phones: the share sheet saves it to Calendar or Files. Unsupported or failed falls back to a download.
    downloadBlob(ics, `overbill-follow-up-${inv.number.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60)}.ics`, "text/calendar");
  }

  const [packError, setPackError] = useState("");
  const [packGate, setPackGate] = useState<GateItem | null>(null), [packReason, setPackReason] = useState(""); // a big claim or a new vendor needs a written reason before the pack is made

  /** The pack is built on the server, which checks the licence. Only what is printed on it is sent, and it is not kept. A medical bill is built here instead. */
  async function fetchPack(): Promise<string | null> {
    if (!finding || !kit) return null;
    setPackError("");
    const gate = gateFor({ ref: `pack:${finding.id}`, invoice: inv, amount: finding.amountAtRisk }, state.invoices, state.ap);
    if (gate && !gate.confirmed) { setPackGate(gate); return null; }
    setPackGate(null);
    const record = state.recovery.find((r) => r.findingId === finding.id);
    const proofs = record ? attachedProofs(state, record) : [];
    const pinned = proofs.map((p) => ({ label: p.label, detail: p.detail }));
    const withProof = { ...kit, citations: [...kit.citations, ...pinned.map((p) => ({ ...p, kind: "history" as const }))] };
    const content = {
      invoice: { number: inv.number, vendorName: inv.vendorName, currency: inv.currency, total: inv.total },
      finding: { amountAtRisk: finding.amountAtRisk, confidence: finding.confidence },
      kit: withProof, message: text,
      ...(inv.integrity ? { source: { sha256: inv.integrity.payloadSha256, ingestedAt: inv.integrity.ingestedAt } } : {}),
    };
    // An earlier bill attached as proof counts too: a medical one keeps the whole pack on this device.
    const bills = [inv, ...proofs.flatMap((p) => state.invoices.filter((i) => i.id === p.id))];
    const marked = bills.some((i) => Boolean(i.medical || state.medicalBills?.[i.id]));
    if (isMedicalPack(marked, [content, bills.flatMap((i) => i.lineItems.map((l) => l.description))])) return disputePackHtml(inv, finding, withProof, text, new Date(), { redact: hideNames, state, source: content.source });
    try {
      const res = await fetch("/api/pro/dispute-pack", {
        method: "POST",
        headers: { "content-type": "application/json", "x-overbill-csrf": "1" },
        body: JSON.stringify({ key: storedLicenseKey(), ...content, redact: hideNames, terms: hideNames ? termsInPack(privateTerms(state), content) : [] }),
      });
      const body = (await res.json()) as { html?: string; error?: string };
      if (res.ok && body.html) return body.html;
      setPackError(body.error ?? "The dispute pack could not be made.");
    } catch { setPackError("Could not reach the server. The dispute pack needs a connection."); }
    return null;
  }

  async function savePack() {
    const html = await fetchPack();
    if (!html) return;
    const name = `overbill-dispute-pack-${hideNames ? "redacted" : inv.number.replace(/[^\p{L}\p{N}-]+/gu, "_") || "invoice"}.html`;
    downloadBlob(new Blob([html], { type: "text/html" }), name);
    downloadBlob(new Blob([JSON.stringify(await buildBundleManifest([{ name, content: html }]), null, 2)], { type: "application/json" }), `${name}.manifest.json`);
  }

  async function printPack() {
    const html = await fetchPack();
    if (html) openBlobInTab(html); // if the browser blocks the tab after the wait, "Save pack" still works
  }

  function keepName() {
    const typed = fills["[Your name]"]?.trim();
    if (typed && !senderName(state.user)) actions.updateUser({ name: typed });
  }

  function askIfSent() {
    if (logged) return;
    setLogProblem("");
    setAsking({ text: plainText(text), date: today() });
    setStep(2);
  }

  function logDisputed() {
    if (logged || !asking) return;
    keepName();
    const { date } = asking;
    const external = stage === "day28", formal = stage === "day14";
    const followUpDate = chaseDays ? new Date(Date.parse(`${date}T00:00:00Z`) + chaseDays * 86_400_000).toISOString().slice(0, 10) : undefined;
    const problems: string[] = [];
    let recorded = 0;
    for (const f of inScope) {
      if (D(f.amountAtRisk).isZero()) continue; // nothing to recover: nothing to track
      const existing = state.recovery.find((r) => r.findingId === f.id) ?? actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: inv.currency, notes: "" });
      // "contacted" moves a flagged case to disputed (never backwards) and sets a follow-up reminder. A complaint to an outside body is a note: the vendor was not contacted.
      const error = actions.recordRecoveryEvent(existing.id, external
        ? { kind: "note", text: `Complaint sent to ${later?.regulator?.name ?? "a dispute body"} on ${date} (drafted in Overbill)` }
        : { kind: "contacted", date, formal, text: formal ? "Formal notice sent (drafted in Overbill)" : "Dispute note sent (drafted in Overbill)", followUpDate });
      if (error) { problems.push(`${f.title}: ${error}`); continue; }
      recorded++;
      if (!opzeg && !external) actions.setSentMessage(existing.id, asking.text);
    }
    if (problems.length && !recorded) { setLogProblem(`Nothing was recorded. ${problems.join(" ")}`); return; }
    setLogProblem(problems.length ? `Not recorded: ${problems.join(" ")}` : "");
    if (recorded) celebrate({ kind: "step", message: "Dispute logged" });
    setAsking(null);
    setLogged(true);
    setStep(3);
  }

  const chip = (active: boolean) => cn("inline-flex h-10 shrink-0 cursor-pointer items-center rounded-full px-3.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", active ? "bg-primary text-primary-foreground" : "bg-muted text-foreground hover:bg-muted/70");

  return (
    <div>
      <p className="mb-3 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-sm text-primary">Overbill never sends anything. Findings are not confirmed errors: check the note, then send it yourself. Not legal advice.</p>

      {step === 1 && <>
      {later?.regulator && <p className="mb-3 rounded-lg border border-border/50 bg-muted/60 px-3 py-2 text-sm text-muted-foreground"><strong className="font-semibold text-foreground">Send this to {later.regulator.name}.</strong> {later.regulator.note}</p>}
      {stage !== "day0" && !later && <p className="mb-3 rounded-lg border border-border/50 bg-muted/60 px-3 py-2 text-sm text-muted-foreground">This rung is not available for this finding.</p>}
      <label htmlFor="note-text" className="mb-1.5 block text-sm font-medium">Draft note {dirty && <span className="font-normal text-muted-foreground">(edited)</span>}</label>
      <Textarea id="note-text" value={text} onChange={(e) => { setEdits((m) => ({ ...m, [key]: e.target.value })); setCopied("idle"); }} rows={10} className="text-sm leading-relaxed" />
      {figureNote && figureCheck && <p role="alert" data-testid="figure-check" className="mt-2 text-sm text-bad">{figureNote} <button type="button" onClick={() => setOwnFigures((o) => new Set([...o, ...figureCheck.violations.map((v) => v.text)]))} className="cursor-pointer font-medium text-primary hover:underline">These are mine, stop warning</button></p>}
      {gate && gate.contradictions.length > 0 && <div role="alert" data-testid="ledger-gate" className="mt-2 rounded-lg border border-bad/30 bg-bad-bg px-3 py-2 text-sm text-bad"><p className="font-medium">Your records disagree with this note.</p><ul className="mt-1 list-disc pl-5">{gate.contradictions.map((c, i) => <li key={i}>{c.claim} {c.ledger}</li>)}</ul></div>}
      {gate && !gate.allowed && <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="size-5 shrink-0 accent-primary" checked={ackText === text} onChange={(e) => setAckText(e.target.checked ? text : null)} /><span>I checked this note against my records and it is right.</span></label>}
      <BlankChips text={edits[key] ?? generated} fills={fills} onFill={(b, v) => setFills((f) => ({ ...f, [b]: v }))} />
      {dirty && <button type="button" onClick={() => setEdits((m) => { const { [key]: _drop, ...rest } = m; void _drop; return rest; })} className="mt-1 min-h-9 cursor-pointer text-xs font-medium text-primary hover:underline">Reset to the suggested wording</button>}
      <p role="status" className="mt-2 min-h-5 text-sm">
        {copied === "ok" && <span className="text-ok">Copied to clipboard.</span>}
        {copied === "evidence" && <span className="text-ok">Evidence copied to clipboard.</span>}
        {copied === "fail" && <span className="text-bad">Couldn’t access the clipboard. Select the text and copy it yourself.</span>}
        {logged && <span className="text-ok"> Logged as disputed in Disputes.</span>}
      </p>

      <Disclosure className="mt-3" title="Change tone, language or what you ask for" subtitle={`${STAGES.find((x) => x.id === stage)?.name ?? ""}, already chosen for you`}>
      {(nth > 1 || memory.back.length > 0 || memory.reply) && (
        <div className="mb-3 rounded-xl border p-3" data-testid="kit-memory">
          {nth > 1 && <p className="mb-2 text-sm font-medium">{ordinal(nth)} time this check has flagged a bill from {inv.vendorName}.</p>}
          <VendorMemoryLines memory={memory} />
        </div>
      )}
      <StageTabs stage={stage} onChange={(st) => { setStage(st); setCopied("idle"); setLogged(false); setAsking(null); }} />
      {!activeLetter && stage === "day0" && (
        <div role="radiogroup" aria-label="Tone" className="mb-3 flex flex-wrap gap-2">
          {(Object.keys(TONE_LABEL) as DisputeTone[]).map((t) => <button key={t} type="button" role="radio" aria-checked={tone === t} onClick={() => { setTone(t); setCopied("idle"); }} className={cn("inline-flex h-11 cursor-pointer items-center rounded-full px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-10", tone === t ? "bg-primary text-primary-foreground" : "bg-muted")}>{TONE_LABEL[t]}</button>)}
        </div>
      )}
      {!activeLetter && stage === "day0" && (
        <div role="radiogroup" aria-label="Note language" className="mb-3 flex flex-wrap gap-2">
          {([["en", "English"], ["nl", "Nederlands"]] as const).map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={lang === v} lang={v} onClick={() => { setLang(v); setCopied("idle"); }} className={cn("inline-flex h-11 cursor-pointer items-center rounded-full px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-10", lang === v ? "bg-primary text-primary-foreground" : "bg-muted")}>{label}</button>)}
        </div>
      )}
      {findings.length > 1 && (
        <div role="group" aria-label="Which finding" className="mb-3">
          <p className="mb-1.5 text-sm font-medium">Which finding?</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={scope === ALL} onClick={() => { setScope(ALL); setCopied("idle"); setLogged(false); }} className={chip(scope === ALL)}>All in one message ({findings.length})</button>
            {findings.map((f, i) => <button key={f.id} type="button" aria-pressed={scope === f.id} title={f.title} onClick={() => { setScope(f.id); setCopied("idle"); setLogged(false); }} className={cn(chip(scope === f.id), "max-w-full")}><span className="truncate">{i + 1}. {f.title.length > 34 ? `${f.title.slice(0, 33)}…` : f.title}</span></button>)}
          </div>
        </div>
      )}

      {rise && stage === "day0" && (
        <div role="group" aria-label="Letter type" className="mb-3">
          <p className="mb-1.5 text-sm font-medium">Price went up? You may be able to leave</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!activeLetter} onClick={() => { setLetter(null); setCopied("idle"); }} className={chip(!activeLetter)}>Dispute note</button>
            {(Object.keys(OPZEG_LABEL) as OpzegReason[]).map((r) => <button key={r} type="button" aria-pressed={activeLetter === r} onClick={() => { setLetter(r); setCopied("idle"); }} className={chip(activeLetter === r)}>Opzegbrief: {OPZEG_LABEL[r]}</button>)}
          </div>
          {activeLetter && <p className="mt-2 text-xs text-muted-foreground">Dutch draft. Whether you can cancel without a penalty depends on your contract and sector (telecom, energy, other), so check your terms or ask the Consumentenbond or ACM ConsuWijzer before you send it. Not legal advice.</p>}
        </div>
      )}

      {finding && !activeLetter && stage === "day0" && (
        <div role="radiogroup" aria-label="What are you asking for?" className="mb-3">
          <p className="mb-1.5 text-sm font-medium">What are you asking for?</p>
          <div className="flex flex-wrap gap-2">
            {availableRequests(finding).map((r) => (
              <button key={r} type="button" role="radio" aria-checked={request === r} onClick={() => { setRequests((m) => ({ ...m, [finding.id]: r })); setCopied("idle"); }} className={chip(request === r)}>{REQUEST_LABEL[r]}</button>
            ))}
          </div>
        </div>
      )}

      {finding && !later && !opzeg && (ws.opener || ws.closer || ws.signoff) && <p data-testid="own-wording" className="mb-2 text-xs text-muted-foreground">Written in your own wording, the phrases you saved on this device. <Link href="/settings?tab=account" className="font-medium text-primary hover:underline">Change them</Link></p>}
      {finding && !later && !opzeg && !(ws.opener || ws.closer || ws.signoff) && <p className="mb-2 text-xs text-muted-foreground">Want it to sound like you? <Link href="/settings?tab=account" className="font-medium text-primary hover:underline">Save your own opening and closing lines</Link>, kept on this device.</p>}
      </Disclosure>

      {finding && kit && stage === "day0" && (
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

          <h3 className="mt-5 text-sm font-semibold">The calculation <span className="font-normal text-muted-foreground">({kit.rule} check)</span></h3>
          <dl className="mt-1.5 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line text-sm sm:grid-cols-4">
            {kit.calculation.map(([k, v]) => <div key={k} className="bg-card px-3 py-2"><dt className="text-xs text-muted-foreground">{k}</dt><dd className={cn("num font-semibold", k === "Difference" && "text-primary")}>{v}</dd></div>)}
          </dl>
          <p className="mt-2 text-sm text-muted-foreground">{kit.why}</p>

          <h3 className="mt-5 text-sm font-semibold">Evidence to attach <span className="font-normal text-muted-foreground">(amounts in {inv.currency})</span></h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm">{kit.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
          {kit.citations.length > 0 && <><h3 className="mt-4 text-sm font-semibold">Where to check it</h3><CiteChips className="mt-1.5" citations={kit.citations} /></>}
          <p className="mt-3 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground"><strong className="text-foreground">What we can’t be sure about:</strong> {kit.uncertainty}</p>
          {packGate && (
            <div role="alert" className="mt-3 rounded-lg bg-muted px-3 py-2 text-sm" data-testid="pack-gate">
              <p className="font-medium">Before the pack is made: {packGate.kinds.map((k) => GATE_LABEL[k]).join(", ")}</p>
              <label className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Why is this fine?
                <input className="min-h-9 min-w-0 flex-1 rounded-lg border bg-background px-2 text-sm text-foreground" value={packReason} onChange={(e) => setPackReason(e.target.value)} placeholder={`At least ${MIN_REASON} characters`} />
              </label>
              <button type="button" className="mt-1 min-h-9 px-1 text-xs font-medium text-primary hover:underline" onClick={() => { const e = actions.confirmGate(packGate, packReason); if (e) setPackError(e); else { setPackGate(null); setPackError(""); } }}>Confirm and record my reason, then make the pack again</button>
            </div>
          )}
          <div className="mt-3"><div className="flex flex-wrap gap-2"><CopyMorph size="sm" done={copied === "evidence"} onClick={() => copyText(hideNames ? maskText(kitSummaryText(inv, finding, kit), matcher(privateTerms(state))) : kitSummaryText(inv, finding, kit), "evidence")}>Copy evidence summary</CopyMorph><label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={hideNames} onChange={(e) => setHideNames(e.target.checked)} />Hide personal details in copies and packs</label>{canPack ? <><Button size="sm" onClick={() => void printPack()}><Printer className="size-3.5" aria-hidden />Print dispute pack</Button><Button size="sm" onClick={() => void savePack()}>Save pack with SHA-256 file</Button></> : <Link href="/pricing" className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-primary hover:underline"><Lock className="size-3.5" aria-hidden />Print dispute pack (Pro)</Link>}</div>{canPack && <p className="mt-2 text-xs text-muted-foreground" data-testid="pack-notice">The pack is put together on our server: the vendor, amounts, bill lines and your message are sent to make it, and are not kept. A bill marked medical is made on this device.</p>}{packError && <p role="alert" className="mt-2 text-sm text-muted-foreground">{packError}</p>}</div>
        </Disclosure>
      )}

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t bg-popover px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] mt-4 flex flex-wrap justify-end gap-2">
        <Button className="min-h-11" onClick={() => { if (dirty && !armCancel) { setArmCancel(true); return; } onDone(); }}>{armCancel ? "Discard my edits" : "Cancel"}</Button>
        <Button className="min-h-11" onClick={() => setStep(2)}>Other ways to send</Button>
        <CopyMorph done={copied === "ok"} className={cn("min-h-11", held && "pointer-events-none opacity-50")} aria-disabled={held || undefined} onClick={() => { if (held) return; keepName(); void copyText(text, "ok"); }}>Copy message</CopyMorph>
        {/* The mail link opens before the question replaces this screen, so the link is still there when the browser follows it. */}
        {canSend && <a href={held ? undefined : mailto} aria-disabled={held || undefined} onClick={(e) => { if (held) { e.preventDefault(); return; } keepName(); setTimeout(askIfSent, 0); }} className={cn("inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground", held && "pointer-events-none opacity-50")}><MailPlus className="size-4" aria-hidden />Open in Mail</a>}
      </div>
      </>}

      {step === 2 && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Overbill never sends anything for you, and this is information, not legal advice. Pick how you want to send it. Once you say it has gone, we’ll record it in Disputes and you can add a follow-up to your calendar.</p>
          {asking && asking.text === plainText(text) && (
            <section aria-label="Did you send it?" className="rounded-xl border border-primary/30 bg-primary/5 p-3">
              <p className="text-sm font-semibold">Did you send it?</p>
              <p className="mt-1 text-xs text-muted-foreground">Nothing is recorded until you say so, so no date is ever claimed for a message you did not send.</p>
              <label className="mt-2 block text-xs text-muted-foreground">Date you sent it<input type="date" max={today()} value={asking.date} onChange={(e) => setAsking({ ...asking, date: e.target.value })} className="mt-1 h-11 w-full rounded-xl border bg-card px-3 text-sm text-foreground" /></label>
              {logProblem && <p role="alert" className="mt-2 text-sm text-bad">{logProblem}</p>}
              <div className="mt-3 flex flex-wrap gap-2"><Button variant="primary" className="min-h-11" disabled={!asking.date || asking.date > today()} onClick={logDisputed}>Yes, record it</Button><Button className="min-h-11" onClick={() => setAsking(null)}>Not yet</Button></div>
            </section>
          )}
          {!canSend && <UpgradeCard feature="dispute-send" />}
          <VendorContact vendorName={inv.vendorName} medical={Boolean(inv.medical || state.medicalBills?.[inv.id])} onUseEmail={canSend ? setTo : undefined} />
          {!canSend && <CopyMorph done={copied === "ok"} className={cn("min-h-11", held && "pointer-events-none opacity-50")} onClick={async () => { if (held) return; if (await copyText(text, "ok")) askIfSent(); }}>Copy</CopyMorph>}
          <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t bg-popover px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-wrap gap-2">
            {canSend && <>
            <label className="w-full text-xs text-muted-foreground">Their email address (optional, it’s usually printed on the bill)<input type="email" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} placeholder="billing@…" className="mt-1 h-11 w-full rounded-xl border bg-card px-3 text-sm text-foreground" /></label>
            <a href={held ? undefined : mailto} aria-disabled={held || undefined} onClick={(e) => { if (held) { e.preventDefault(); return; } askIfSent(); }} className={cn("inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground", held && "pointer-events-none opacity-50")}><MailPlus className="size-4" aria-hidden />Open in Mail</a>
            <MoreOptions label="Share or copy instead">
            {canShare && <Button className="min-h-11" disabled={Boolean(held)} onClick={async () => { if (await shareText(kit?.subject ?? `Invoice ${inv.number}`, text) === "shared") askIfSent(); }}><Share2 className="size-4" aria-hidden />Share (Mail, WhatsApp…)</Button>}
            <CopyMorph done={copied === "ok"} className={cn("min-h-11", held && "pointer-events-none opacity-50")} onClick={async () => { if (held) return; if (await copyText(text, "ok")) askIfSent(); }}>Copy</CopyMorph>
            </MoreOptions>
            </>}
            <Button className="min-h-11" onClick={() => setStep(1)}>Back</Button>
          </div>
          <p role="status" className="min-h-5 text-sm text-bad">{copied === "fail" && "Couldn't access the clipboard. Go back, select the text and copy it yourself."}</p>
        </div>
      )}

      {step === 3 && (
        <div role="status" className="space-y-3">
          <p className="flex items-center gap-2 text-base font-semibold text-ok"><Owl size={36} mood="win" /><Check className="size-5" aria-hidden />{stage !== "day0" ? "Done. It is on the case timeline." : inScope.some((f) => !D(f.amountAtRisk).isZero()) ? "Done. This bill is now in Disputes." : "Done. No amount is at stake, so nothing was added to Disputes."}</p>
          {logProblem && <p role="alert" className="text-sm text-bad">{logProblem}</p>}
          {stage === "day0" && <p className="text-sm text-muted-foreground">Add a reminder to your calendar, so you hear about it if the vendor doesn’t reply within a week. Overbill can’t message you while it’s closed.</p>}
          <div className="flex flex-wrap gap-2"><a href="/disputes" className="inline-flex h-11 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground">View Disputes</a><Button className="min-h-11" onClick={addFollowUp}><CalendarPlus className="size-4" aria-hidden />Add to calendar (7 days)</Button><Button className="min-h-11" onClick={onDone}>Close</Button></div>
          <ContinueFromData ctx={{ invoiceId: inv.id, skip: ["/disputes"] }} title="While you wait for a reply" className="mt-2 max-w-none" />
        </div>
      )}
    </div>
  );
}

/** Segmented pill bar for the three rungs; the active pill slides between them on a spring. */
function StageTabs({ stage, onChange }: { stage: DisputeStage; onChange: (s: DisputeStage) => void }) {
  return (
    <div role="tablist" aria-label="Escalation stage" className="mb-4 grid grid-cols-3 gap-1 rounded-full border border-border/50 bg-muted/60 p-1">
      {STAGES.map((st) => {
        const active = st.id === stage;
        return (
          <button key={st.id} type="button" role="tab" aria-selected={active} onClick={() => onChange(st.id)}
            className={cn("relative min-h-11 cursor-pointer rounded-full px-2 py-1.5 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:min-h-10", active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
            {active && <motion.span layoutId="dispute-stage-pill" transition={SPRING} className="absolute inset-0 rounded-full bg-primary" />}
            <span className="relative block text-xs leading-tight font-semibold opacity-80">{st.day}</span>
            <span className="relative block text-xs leading-tight font-semibold sm:text-sm">{st.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Each [blank] left in the draft becomes a chip you type into; it turns green once filled and the letter updates in place. */
function BlankChips({ text, fills, onFill }: { text: string; fills: Record<string, string>; onFill: (blank: string, value: string) => void }) {
  const blanks = [...new Set([...unfilledBlanks(text), ...Object.keys(fills).filter((b) => fills[b].trim())])];
  if (!blanks.length) return null;
  const left = blanks.filter((b) => !fills[b]?.trim()).length;
  return (
    <div data-testid="unfilled-notice" className="mt-3 rounded-xl border border-border/50 bg-muted/40 p-3">
      <p role="status" className="mb-2 text-xs text-muted-foreground">{left ? `${left} blank${left === 1 ? "" : "s"} to fill in before you send. Type here and the message updates.` : "All blanks filled in."}</p>
      <div className="flex flex-wrap gap-2">
        {blanks.map((b) => {
          const done = Boolean(fills[b]?.trim());
          return (
            <label key={b} className={cn("inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors focus-within:ring-2 focus-within:ring-ring", done ? "border-ok-line bg-ok-bg text-ok" : "border-warn-line bg-warn-bg text-warn")}>
              {done ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
              <span className="font-medium">{b.slice(1, -1)}</span>
              <input value={fills[b] ?? ""} onChange={(e) => onFill(b, e.target.value)} aria-label={`Fill in ${b.slice(1, -1)}`} placeholder="type here" maxLength={80} className="num h-7 w-28 min-w-0 rounded-md border-0 bg-background/60 px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring placeholder:text-muted-foreground" />
            </label>
          );
        })}
      </div>
    </div>
  );
}

/** Copy button whose icon and label morph into a check on success. */
function CopyMorph({ done, onClick, children, size, className }: { done: boolean; onClick: () => void; children: React.ReactNode; size?: "sm" | "md"; className?: string }) {
  const reduce = useStill();
  return (
    <Button size={size} className={className} onClick={onClick} aria-live="polite">
      <span className="relative grid size-4 place-items-center" aria-hidden>
        <AnimatePresence mode="wait" initial={false}>
          {done
            ? <motion.span key="ok" initial={reduce ? false : { scale: 0.4, rotate: -45, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} exit={{ opacity: 0 }} transition={SPRING} className="text-ok"><Check className="size-4" /></motion.span>
            : <motion.span key="copy" initial={reduce ? false : { scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} transition={SPRING}><ClipboardCopy className="size-4" /></motion.span>}
        </AnimatePresence>
      </span>
      {done ? "Copied to clipboard" : children}
    </Button>
  );
}
