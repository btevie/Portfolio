"use client";
import { senderName } from "@/lib/sender";
import { downloadBlob } from "@/lib/download";
import Link from "next/link";
import { useState } from "react";
import { CalendarPlus, ClipboardCheck, Copy, FileText, Lock, Trash2 } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { actions, useAppState } from "@/lib/data/store";
import { deadlinesCalendar } from "@/lib/calendar";
import { looksDutch } from "@/lib/dispute-nl";
import { fmtDate } from "@/lib/format";
import { isSimulated } from "@/lib/evidence";
import { eigenRisicoMonths, eigenRisicoQuestions, EIGEN_RISICO, planFromRemaining } from "@/lib/eigen-risico";
import { deductibleOdds } from "@/lib/insights/montecarlo";
import { buildMedicalRequest, billDetail, CHECKS, CODE_CHECKS_ASOF, CODE_CHECKS_SOURCE, codeChecks, compareStatementLines, deadlineState, deadlineWhen, emptyMedical, GLOSSARY, insurerGap, isDutchDental, needsChecks, nextStep, planQuestions, visitKey, visitSummary, withDetected, type RequestKind } from "@/lib/medical-tracking";
import type { Invoice, MedicalBill } from "@/lib/types";
import { UnfilledNotice } from "@/components/unfilled";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { InfoTip } from "@/components/ui/info-tip";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Button, Disclosure, Field, fieldClass, Modal } from "@/components/ui";

function download(name: string, text: string, type: string) {
  downloadBlob(text, name, type);
}

/**
 * What the person has checked on a medical bill, what their insurer's statement says they owe, drafted requests and dates.
 * "Checked" never means "correct". Nothing is sent anywhere: drafts are text to copy.
 */
export function MedicalTracker({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const m = withDetected(inv, state.medicalBills?.[inv.id] ?? emptyMedical());
  const detail = billDetail(inv);
  const asOf = today();
  const gap = insurerGap(inv, m, asOf);
  const step = nextStep(inv, m, asOf);
  const held = needsChecks(m);
  const [figure, setFigure] = useState(m.patientResponsibility ?? "");
  const [stmtDate, setStmtDate] = useState(m.statementDate ?? "");
  const [figureError, setFigureError] = useState("");
  const [person, setPerson] = useState(m.forPerson ?? "");
  const [account, setAccount] = useState("");
  const [draft, setDraft] = useState<{ kind: RequestKind; text: string; notes: string[]; subject: string } | null>(null);
  const [acctInput, setAcctInput] = useState("");
  /** Applied once, when typing is done: replacing on every keystroke would swap short partial values (a single "1") everywhere they appear in the letter. */
  function commitAccount() {
    if (!draft) return;
    const next = acctInput.trim();
    if (next === account.trim()) return;
    const from = account.trim() ? account : "[account number]";
    setAccount(next);
    setDraft({ ...draft, text: draft.text.split(from).join(next || "[account number]") });
  }
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const [withFigure, setWithFigure] = useState(false);
  const [dl, setDl] = useState({ date: "", label: "", source: "" });
  const [dlError, setDlError] = useState("");

  const tick = (field: (typeof CHECKS)[number]["field"], on: boolean) => actions.updateMedical(inv.id, { [field]: on ? asOf : undefined, ...(field === "itemisedReceivedOn" ? { itemisedNotReceived: on ? undefined : true } : {}) });
  const money = (v: string) => formatMoney(v, inv.currency);

  function open(kind: RequestKind, includeFigure = withFigure) {
    const r = buildMedicalRequest(kind, inv, m, senderName(state.user), { includeStatementFigure: includeFigure });
    setDraft({ kind, text: `Subject: ${r.subject}\n\n${r.message}`, notes: r.notes, subject: r.subject }); setCopied(null); setAccount(""); setAcctInput("");
  }
  function saveFigure() {
    const e = actions.updateMedical(inv.id, { patientResponsibility: figure.trim(), statementDate: stmtDate });
    setFigureError(e ?? "");
  }
  function addDeadline(e: React.FormEvent) {
    e.preventDefault();
    const err = actions.addMedicalDeadline(inv.id, dl);
    if (err) setDlError(err); else { setDl({ date: "", label: "", source: "" }); setDlError(""); }
  }
  const deadlines = [...m.deadlines].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <section aria-label="Your checks on this medical bill" className="space-y-4 rounded-xl bg-card p-4 ring-1 ring-line sm:p-5" data-testid="medical-tracker">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold"><ClipboardCheck className="size-5 text-muted-foreground" aria-hidden />Your checks on this bill<InfoTip label="your checks">Overbill never contacts your provider or insurer. A tick means you checked something, not that the bill is correct.</InfoTip></h2>
      </div>

      <div className="border-y border-line py-3" aria-label="Next step">
        <p className="text-xs font-medium text-muted-foreground">Next step</p>
        <p className="mt-0.5 text-sm font-semibold">{step.title}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{step.detail}</p>
        {(step.key === "itemised" || step.key === "ask_difference") && <Button size="sm" className="mt-3 min-h-11 w-full sm:w-auto" onClick={() => open("itemised", step.key === "ask_difference")}><FileText className="size-4" aria-hidden />{step.key === "itemised" ? "Draft a request for an itemised bill" : "Draft a request to explain the difference"}</Button>}
      </div>

      <Tabs defaultValue="todo" className="gap-4">
        <TabsList className="grid w-full grid-cols-3 group-data-horizontal/tabs:h-auto">
          {[["todo", "To check"], ["insurer", "Insurer"], ["dates", "Dates & visit"]].map(([v, label]) => <TabsTrigger key={v} value={v} className="min-h-11">{label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="todo" keepMounted className="space-y-4">
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">Checklist</legend>
        <div className="space-y-2">
          {CHECKS.map((c) => (
            <label key={c.key} className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={Boolean(m[c.field])} onChange={(e) => tick(c.field, e.target.checked)} />
              <span><span className="font-medium">{c.label}</span>{m[c.field] && <span className="text-muted-foreground">{c.key === "itemised" && m.itemisedDetected ? `, ticked from the ${detail.lines} line${detail.lines === 1 ? "" : "s"} on this bill` : `, ticked by you on ${fmtDate(m[c.field]!)}`}</span>}<span className="block text-xs text-muted-foreground">{c.why}</span></span>
            </label>
          ))}
        </div>
        {isDutchDental(inv) && detail.itemised && !detail.codes && (
          <div className="mt-2 rounded-xl bg-muted px-3.5 py-3 text-sm" role="note">
            <p>The lines have no UPT tariff codes (such as C002 or X10), so the price of each treatment cannot be checked. Ask the practice for them.</p>
            <Button size="sm" className="mt-2 min-h-11" onClick={() => open("itemised")}>Ask for the tariff codes</Button>
          </div>
        )}
        {held && (
          <div className="mt-2 rounded-xl bg-warn-bg px-3.5 py-3 text-sm text-warn ring-1 ring-warn-line" role="status">
            <p>This bill waits on the pay run until both are ticked. It is due {fmtDate(inv.dueDate)}, so don’t let it slip past that date without deciding what to do.</p>
            <Button size="sm" className="mt-2 min-h-11" onClick={() => actions.updateMedical(inv.id, { payAnywayOn: asOf })}>I’ll pay without these checks</Button>
          </div>
        )}
        {m.payAnywayOn && !held && <p className="mt-2 text-xs text-muted-foreground">You chose on {fmtDate(m.payAnywayOn)} to pay without every check. <button type="button" className="min-h-11 cursor-pointer font-medium text-primary hover:underline" onClick={() => actions.updateMedical(inv.id, { payAnywayOn: undefined })}>Undo</button></p>}
      </fieldset>

      <div>
        <h3 className="text-sm font-semibold">Draft a request (you send it)</h3>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <Button size="sm" className="min-h-11" onClick={() => open("itemised")}>Ask for an itemised bill</Button>
          <Button size="sm" className="min-h-11" onClick={() => open("hold")}>Request a hold (not a legal stay)</Button>
        </div>
      </div>

        </TabsContent>
        <TabsContent value="insurer" keepMounted className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">What your insurer statement (Vergoedingsoverzicht / EOB) says you owe</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">Look for &ldquo;patient responsibility&rdquo; on the statement. Type it in; Overbill compares two numbers and reads nothing from your insurer.</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <Field label={`Patient responsibility (${inv.currency})`} htmlFor={`med-pr-${inv.id}`}><input id={`med-pr-${inv.id}`} inputMode="decimal" className={fieldClass} value={figure} onChange={(e) => setFigure(e.target.value)} placeholder="e.g. 120.50" /></Field>
          <Field label="Date on the statement" htmlFor={`med-sd-${inv.id}`}><input id={`med-sd-${inv.id}`} type="date" max={asOf} className={fieldClass} value={stmtDate} onChange={(e) => setStmtDate(e.target.value)} /></Field>
        </div>
        <div className="mt-2 flex items-center gap-3"><Button size="sm" onClick={saveFigure}>Save</Button>{figureError && <p role="alert" className="text-sm text-bad">{figureError}</p>}</div>
        {gap && (
          <div role="status" className={`mt-3 rounded-xl px-3.5 py-3 text-sm ring-1 ${gap.kind === "bill_higher" ? "bg-warn-bg text-warn ring-warn-line" : "bg-muted/50 ring-line"}`}>
            <p className="font-medium">{gap.kind === "bill_higher" ? `Bill is ${money(gap.amount.toFixed(2))} higher than your statement` : gap.kind === "bill_lower" ? `Bill is ${money(gap.amount.toFixed(2))} lower than your statement` : "These match"}</p>
            <p className="mt-1 text-foreground/80">{gap.text}</p>
            <p className="mt-1 text-xs text-muted-foreground">How: bill total {money(inv.total)} minus patient responsibility {money(m.patientResponsibility!)}. Nothing here is confirmed.</p>
          </div>
        )}
      </div>

      <StatementLines inv={inv} m={m} />
      <CodeNotes inv={inv} />
      <PlanCard inv={inv} m={m} />
        </TabsContent>
        <TabsContent value="dates" keepMounted className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Dates to remember</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">Appeal windows, payment plans, collection notices. Overbill never works a date out: enter it from the letter and say where it came from.</p>
        {deadlines.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No dates entered. That does not mean there are none: check your letters.</p> : (
          <ul className="mt-2 divide-y divide-line">
            {deadlines.map((d) => { const st = deadlineState(d, asOf); return (
              <li key={d.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0"><span className={`font-medium ${st.status === "overdue" ? "text-bad" : ""}`}>{d.label}: {fmtDate(d.date)}</span> <span className="text-muted-foreground">({deadlineWhen(st.days)})</span>
                  <span className="block text-xs text-muted-foreground">Source you gave: {d.source}. Entered {fmtDate(d.addedOn)}. Check it against the original letter.</span></span>
                <button type="button" aria-label={`Remove ${d.label}`} onClick={() => actions.removeMedicalDeadline(inv.id, d.id)} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-bad"><Trash2 className="size-4" aria-hidden /></button>
              </li>); })}
          </ul>
        )}
        <form onSubmit={addDeadline} className="mt-2 grid gap-3 sm:grid-cols-[10rem_1fr]">
          <Field label="Date" htmlFor={`dl-d-${inv.id}`}><input id={`dl-d-${inv.id}`} type="date" className={fieldClass} value={dl.date} onChange={(e) => setDl({ ...dl, date: e.target.value })} /></Field>
          <Field label="What it is for" htmlFor={`dl-l-${inv.id}`}><input id={`dl-l-${inv.id}`} className={fieldClass} maxLength={120} value={dl.label} onChange={(e) => setDl({ ...dl, label: e.target.value })} placeholder="e.g. appeal window ends" /></Field>
          <div className="sm:col-span-2"><Field label="Where this date came from" htmlFor={`dl-s-${inv.id}`}><input id={`dl-s-${inv.id}`} className={fieldClass} maxLength={200} value={dl.source} onChange={(e) => setDl({ ...dl, source: e.target.value })} placeholder="e.g. collection letter dated 3 Nov" /></Field></div>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><Button size="sm" type="button" onClick={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}>Add date</Button>
            {deadlines.length > 0 && <button type="button" className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline" onClick={() => download("overbill-medical-dates.ics", deadlinesCalendar(deadlines.map((d) => ({ ...d, title: `${inv.vendorName} ${inv.number}` }))), "text/calendar")}><CalendarPlus className="size-4" aria-hidden />Add to my calendar (.ics)</button>}
            {dlError && <p role="alert" className="text-sm text-bad">{dlError}</p>}</div>
        </form>
      </div>

      <Field label="Whose bill is this? (optional)" htmlFor={`med-who-${inv.id}`} hint="For your own sorting. It is never put into a drafted request.">
        <input id={`med-who-${inv.id}`} className={fieldClass} maxLength={60} value={person} onChange={(e) => setPerson(e.target.value)} onBlur={() => actions.updateMedical(inv.id, { forPerson: person.trim() })} placeholder="me, or a first name" />
      </Field>

      <VisitCard inv={inv} m={m} />

        </TabsContent>
      </Tabs>

      <div className="space-y-2 border-t border-line pt-3 text-sm">
        <p className="text-sm"><a href="/medical-audit" className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-2">Open the private medical audit</a> <span className="text-muted-foreground">(encrypted, no network)</span></p>
        <p role="note" className="flex flex-wrap items-center gap-1.5 text-muted-foreground"><Lock className="size-4" aria-hidden />Saved unencrypted. <Link href="/settings?tab=privacy" className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-2">Turn on the lock</Link><InfoTip label="sensitive medical details">Anyone who uses this browser profile could read them. Don’t use Overbill for medical bills on a shared or public computer. <Link href="/data" className="underline">Make an encrypted backup</Link> for a locked copy. Don’t put diagnoses or patient numbers in notes.</InfoTip></p>
        <Sheet>
          <SheetTrigger className="min-h-11 cursor-pointer font-medium underline underline-offset-2">Need help with insurance terms?</SheetTrigger>
          <SheetContent className="overflow-y-auto">
            <SheetHeader><SheetTitle>What these words mean</SheetTitle></SheetHeader>
            <dl className="divide-y divide-line px-4 pb-4">{GLOSSARY.map((g) => <div key={g.term} className="py-2.5"><dt className="text-sm font-medium">{g.term}</dt><dd className="mt-0.5 text-sm text-muted-foreground">{g.meaning}</dd></div>)}</dl>
          </SheetContent>
        </Sheet>
      </div>

      {(m.requests?.length ?? 0) > 0 && (
        <ul aria-label="Requests you sent" className="divide-y divide-line rounded-xl text-sm ring-1 ring-line">{m.requests!.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <span>{r.kind === "hold" ? "Hold request" : "Itemised bill request"} sent {fmtDate(r.sentOn)}. {r.repliedOn ? `Reply ${fmtDate(r.repliedOn)}.` : r.replyBy < asOf ? <strong className="text-warn">Reply overdue since {fmtDate(r.replyBy)}.</strong> : `Reply expected by ${fmtDate(r.replyBy)}.`}</span>
            {!r.repliedOn && <Button size="sm" onClick={() => actions.markRequestReplied(inv.id, r.id)}>They replied</Button>}
          </li>
        ))}</ul>
      )}
      <Modal open={draft !== null} onClose={() => setDraft(null)} title={draft?.kind === "hold" ? "Request a hold" : "Request an itemised bill"} wide>
        {draft && (
          <div className="space-y-3">
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{draft.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            {m.patientResponsibility && <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-[var(--primary)]" checked={withFigure} onChange={(e) => { setWithFigure(e.target.checked); open(draft.kind, e.target.checked); }} />Mention what my insurer’s statement says I owe ({money(m.patientResponsibility)})</label>}
            <Field label="Your account number (optional)" htmlFor="med-account" hint="Fills in [account number] below. It stays in this draft and is not saved.">
              <input id="med-account" className={fieldClass} value={acctInput} autoComplete="off" onChange={(e) => setAcctInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitAccount(); } }} onBlur={commitAccount} />
            </Field>
            <label htmlFor="med-draft" className="sr-only">Draft request</label>
            <textarea id="med-draft" rows={14} className={`${fieldClass} h-auto text-sm leading-relaxed`} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
            <UnfilledNotice text={draft.text} />
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" className="min-h-11" onClick={async () => { try { await navigator.clipboard.writeText(draft.text); setCopied("ok"); } catch { setCopied("fail"); } }}><Copy className="size-4" aria-hidden />Copy</Button>
              <Button className="min-h-11" onClick={() => { actions.logSentRequest(inv.id, draft.kind === "hold" ? "hold" : "itemised"); setDraft(null); }}>I sent this: log it</Button>
              <Button className="min-h-11" onClick={() => setDraft(null)}>Close</Button>
              <span role="status" className={`text-sm ${copied === "fail" ? "text-bad" : "text-muted-foreground"}`}>{copied === "ok" ? "Copied. Nothing was sent." : copied === "fail" ? "Couldn't copy. Select the text and copy it yourself." : ""}</span>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}

/** Lines from the insurer's statement, typed in, set against the bill's own lines. */
function StatementLines({ inv, m }: { inv: Invoice; m: MedicalBill }) {
  const [f, setF] = useState({ label: "", code: "", patientOwes: "", allowed: "" });
  const [error, setError] = useState("");
  const cmp = compareStatementLines(inv, m);
  const money = (v: string) => formatMoney(v, inv.currency);
  function add(e: React.FormEvent) {
    e.preventDefault();
    const err = actions.addEobLine(inv.id, f);
    if (err) setError(err); else { setF({ label: "", code: "", patientOwes: "", allowed: "" }); setError(""); }
  }
  return (
    <Disclosure title="Compare line by line" subtitle={cmp ? `${cmp.rows.length} line${cmp.rows.length === 1 ? "" : "s"}, ${cmp.unpaired} not paired` : "Type in the lines from your insurer's statement"}>
      <div className="space-y-3 px-5 py-4">
        <p className="text-xs text-muted-foreground">Add each line from the statement with what it says you owe. Lines are paired by billing code, or by identical wording. Overbill never guesses a pairing.</p>
        {cmp && (
          <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
            {cmp.rows.map((r, i) => (
              <li key={i} className="px-3.5 py-2.5 text-sm">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-medium">{r.label}</span><span className="num text-xs text-muted-foreground">{r.billAmount !== undefined && <>Bill {money(r.billAmount)}</>}{r.billAmount !== undefined && r.statementAmount !== undefined && ", "}{r.statementAmount !== undefined && <>You owe {money(r.statementAmount)}</>}{r.allowedAmount !== undefined && <>, Allowed {money(r.allowedAmount)}</>}</span></p>
                <p className={`mt-0.5 text-xs ${r.kind === "paired" && r.difference && Number(r.difference) > 0 ? "font-medium text-warn" : "text-muted-foreground"}`}>{r.note}</p>
              </li>
            ))}
            <li className="flex justify-between bg-muted/40 px-3.5 py-2 text-xs"><span>Bill lines total {money(cmp.billLinesTotal)}</span><span>Statement lines total {money(cmp.statementTotal)}</span></li>
          </ul>
        )}
        {(m.eobLines ?? []).length > 0 && (
          <ul className="space-y-1">{(m.eobLines ?? []).map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span className="min-w-0 truncate">{l.label}{l.code ? ` (${l.code})` : ""}: {money(l.patientOwes)}{l.allowed ? `, allowed ${money(l.allowed)}` : ""}</span>
              <button type="button" aria-label={`Remove statement line ${l.label}`} onClick={() => actions.removeEobLine(inv.id, l.id)} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-muted hover:text-bad"><Trash2 className="size-4" aria-hidden /></button></li>))}</ul>
        )}
        <form onSubmit={add} className="grid gap-3 sm:grid-cols-[1fr_7rem_8rem]">
          <Field label="Statement line" htmlFor={`eob-l-${inv.id}`}><input id={`eob-l-${inv.id}`} className={fieldClass} maxLength={120} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Blood test" /></Field>
          <Field label="Code (optional)" htmlFor={`eob-c-${inv.id}`}><input id={`eob-c-${inv.id}`} className={fieldClass} maxLength={8} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="80053" /></Field>
          <Field label={`You owe (${inv.currency})`} htmlFor={`eob-a-${inv.id}`}><input id={`eob-a-${inv.id}`} inputMode="decimal" className={fieldClass} value={f.patientOwes} onChange={(e) => setF({ ...f, patientOwes: e.target.value })} placeholder="0.00" /></Field>
          <Field label="Allowed (optional)" htmlFor={`eob-w-${inv.id}`}><input id={`eob-w-${inv.id}`} inputMode="decimal" className={fieldClass} value={f.allowed} onChange={(e) => setF({ ...f, allowed: e.target.value })} placeholder="80.00" /></Field>
          <div className="flex items-center gap-3 sm:col-span-3"><Button size="sm" type="button" onClick={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}>Add line</Button>{error && <p role="alert" className="text-sm text-bad">{error}</p>}</div>
        </form>
      </div>
    </Disclosure>
  );
}

/** Prompts about billing codes on the itemised bill. Hidden when the lines carry no codes. */
function CodeNotes({ inv }: { inv: Invoice }) {
  const notes = codeChecks(inv);
  if (notes.length === 0) return null;
  return (
    <div className="rounded-xl bg-warn-bg px-3.5 py-3 text-sm text-warn ring-1 ring-warn-line" data-testid="code-notes">
      <p className="font-medium">Billing codes worth asking about</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-foreground/80">{notes.map((n) => <li key={n.id}>{n.text}</li>)}</ul>
      <p className="mt-2 text-xs text-muted-foreground">Prompts, not findings: codes can be correct. Checked against a short built-in list as of {fmtDate(CODE_CHECKS_ASOF)}. Source: {CODE_CHECKS_SOURCE}</p>
    </div>
  );
}

/** Plan-year deductible and out-of-pocket figures the person types in, used to ask questions about this bill. */
function oddsWords(o: NonNullable<ReturnType<typeof deductibleOdds>>): string {
  const name = (m: number) => new Date(Date.UTC(2000, m - 1, 1)).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
  const end = o.byMonth[o.byMonth.length - 1], likely = o.byMonth.find((x) => x.p >= 0.8);
  return likely ? `About ${Math.round(likely.p * 100)}% chance you use up the rest of your eigen risico by the end of ${name(likely.month)}.` : `About ${Math.round(end.p * 100)}% chance you use up the rest of your eigen risico this year.`;
}

function PlanCard({ inv, m }: { inv: Invoice; m: MedicalBill }) {
  const state = useAppState();
  const plan = state.medicalPlan;
  const [f, setF] = useState({ deductible: plan?.deductible ?? "", deductibleMet: plan?.deductibleMet ?? "", outOfPocketMax: plan?.outOfPocketMax ?? "", outOfPocketMet: plan?.outOfPocketMet ?? "" });
  const [error, setError] = useState("");
  const [remaining, setRemaining] = useState("");
  const q = [...planQuestions(inv, m, plan, today()), ...eigenRisicoQuestions(inv, state.invoices, plan)];
  // Only for a plan of this calendar year in euros: the eigen risico starts again every 1 January.
  const odds = plan?.deductible && plan.currency === "EUR" && plan.year === Number(today().slice(0, 4))
    ? deductibleOdds(eigenRisicoMonths(state.invoices.filter((i) => !isSimulated(i)), today()), Number(plan.deductible) - Number(plan.deductibleMet || 0), Number(today().slice(5, 7))) : null;
  function save() {
    const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim() !== "").map(([k, v]) => [k, v.trim()]));
    const err = actions.setMedicalPlan(Object.keys(clean).length ? { year: new Date().getFullYear(), currency: inv.currency, asOf: today(), ...clean } : null);
    setError(err ?? "");
  }
  function saveRemaining() {
    const p = planFromRemaining(remaining.trim(), today(), new Date().getFullYear());
    if (!p) return setError(`Enter what is left of your eigen risico, between 0 and ${EIGEN_RISICO}.`);
    setError(actions.setMedicalPlan(p) ?? "");
    setF({ deductible: p.deductible ?? "", deductibleMet: p.deductibleMet ?? "", outOfPocketMax: f.outOfPocketMax, outOfPocketMet: f.outOfPocketMet });
  }
  const field = (k: keyof typeof f, label: string) => <Field label={label} htmlFor={`plan-${k}-${inv.id}`}><input id={`plan-${k}-${inv.id}`} inputMode="decimal" className={fieldClass} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} placeholder="0.00" /></Field>;
  return (
    <Disclosure title="Your plan year" subtitle={plan ? `Deductible and out-of-pocket figures from ${fmtDate(plan.asOf ?? today())}` : "Optional: deductible and out-of-pocket maximum"}>
      <div className="space-y-3 px-5 py-4">
        <p className="text-xs text-muted-foreground">Copy these from your insurer’s statement or plan summary ({inv.currency}). They are saved once for all your medical bills, and only used to raise questions.</p>
        {inv.currency === "EUR" && (isDutchDental(inv) || looksDutch(inv) || /zorg|ziekenhuis|huisarts|apotheek|fysio/i.test(inv.vendorName) || inv.lineItems.some((l) => /eigen\s*risico/i.test(l.description))) && (
          <div className="rounded-lg bg-muted/60 p-3">
            <p className="text-sm font-medium">Dutch eigen risico (yearly deductible, €{EIGEN_RISICO})</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Enter what is left (see your insurer). Bills are checked for double counting and GP care, which should not count.</p>
            {isDutchDental(inv) && <p className="mt-1 text-xs text-muted-foreground">Dental care for adults is usually outside basic insurance, so it does not normally count towards your eigen risico.</p>}
            <div className="mt-2 flex flex-wrap items-end gap-2"><div className="w-40"><Field label="Eigen risico left to pay" htmlFor={`er-left-${inv.id}`}><input id={`er-left-${inv.id}`} inputMode="decimal" className={fieldClass} value={remaining} onChange={(e) => setRemaining(e.target.value)} placeholder={EIGEN_RISICO} /></Field></div><Button size="sm" onClick={saveRemaining}>Save</Button></div>
            {odds && <p className="num mt-2 text-xs" data-testid="deductible-odds">{oddsWords(odds)} Based on {odds.months} months of your own bills; an estimate, not a promise.</p>}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">{field("deductible", "Yearly deductible")}{field("deductibleMet", "Deductible paid so far")}{field("outOfPocketMax", "Out-of-pocket maximum")}{field("outOfPocketMet", "Out-of-pocket paid so far")}</div>
        <div className="flex items-center gap-3"><Button size="sm" onClick={save}>Save plan figures</Button>{error && <p role="alert" className="text-sm text-bad">{error}</p>}</div>
        {q.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-warn" role="status">{q.map((t) => <li key={t}>{t}</li>)}</ul>}
      </div>
    </Disclosure>
  );
}

/** Bills that belong to one visit or stay, compared together with the statement. */
function VisitCard({ inv, m }: { inv: Invoice; m: MedicalBill }) {
  const state = useAppState();
  const [label, setLabel] = useState(m.visit ?? "");
  const key = visitKey(m.visit ?? "");
  const stmt = key ? state.medicalVisits?.[key] : undefined;
  const [figure, setFigure] = useState(stmt?.patientResponsibility ?? "");
  const [error, setError] = useState("");
  const bills = key ? state.invoices.filter((i) => i.medical && !i.isCredit && visitKey(state.medicalBills?.[i.id]?.visit ?? "") === key).map((i) => ({ inv: i, med: withDetected(i, state.medicalBills?.[i.id] ?? emptyMedical()) })) : [];
  const sum = key ? visitSummary(m.visit!, bills, stmt) : null;
  return (
    <Disclosure title="Group with the same visit" subtitle={m.visit ? `${m.visit}: ${bills.length} bill${bills.length === 1 ? "" : "s"}` : "Facility, doctor and lab bills often arrive separately"}>
      <div className="space-y-3 px-5 py-4">
        <Field label="Visit or stay" htmlFor={`visit-${inv.id}`} hint="Use the same label on each bill from the visit, for example Hospital stay Nov 2026.">
          <input id={`visit-${inv.id}`} className={fieldClass} maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} onBlur={() => actions.updateMedical(inv.id, { visit: label.trim() })} placeholder="Hospital stay Nov 2026" />
        </Field>
        {sum && (
          <>
            <ul className="divide-y divide-line rounded-xl ring-1 ring-line">{bills.map((b) => <li key={b.inv.id} className="flex justify-between gap-3 px-3.5 py-2 text-sm"><Link href={`/invoices/${b.inv.id}`} className="min-w-0 truncate font-medium hover:underline">{b.inv.vendorName} {b.inv.number}</Link><span className="num shrink-0">{formatMoney(b.inv.total, b.inv.currency)}</span></li>)}</ul>
            <Field label={`One statement figure for the whole visit (${sum.currency}, optional)`} htmlFor={`visit-fig-${inv.id}`}><input id={`visit-fig-${inv.id}`} inputMode="decimal" className={fieldClass} value={figure} onChange={(e) => setFigure(e.target.value)} placeholder="Patient responsibility for the visit" /></Field>
            <div className="flex items-center gap-3"><Button size="sm" onClick={() => setError(actions.setVisitStatement(m.visit!, figure.trim(), "") ?? "")}>Save</Button>{error && <p role="alert" className="text-sm text-bad">{error}</p>}</div>
            <p role="status" className={`rounded-xl px-3.5 py-3 text-sm ring-1 ${sum.gap && sum.gap.gt(0) ? "bg-warn-bg text-warn ring-warn-line" : "bg-muted/50 ring-line"}`}>{sum.text} Not confirmed.</p>
          </>
        )}
      </div>
    </Disclosure>
  );
}
