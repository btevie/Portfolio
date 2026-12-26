"use client";
import { CoverDate } from "@/components/cover-date";
import { PayQr } from "@/components/pay-qr";
import { DentalCheck } from "@/components/dental-check";
import { useBusinessTools, useForensic } from "@/lib/prefs";
import { billsListHref } from "@/lib/list-return";
import { ReconciliationBanner } from "@/components/reconciliation-banner";
import { DisputeRange } from "@/components/dispute-range";
import { holdOf, isVerified } from "@/lib/audit/reconcile-gate";
import { BillDocument } from "@/components/bill-document";
import { DeltaBadge } from "@/components/delta-badge";
import { CuePills } from "@/components/hidden-findings";
import { lineCues, refsOf, trapOf } from "@/lib/hidden-findings";
import { LifecyclePills } from "@/components/lifecycle-pills";
import { ProofExport } from "@/components/proof-export";
import { lineDeltas } from "@/lib/line-delta";
import { senderName } from "@/lib/sender";
import { findingRef, isFindingRef } from "@/lib/private-ref";
import { PayloadPanel } from "@/components/niche/payload-panel";
import { Scenarios } from "@/components/insights/scenarios";
import { BillCoding, BillOrigin } from "@/components/bill-coding";
import { TotalProofCard } from "@/components/quant/total-proof-card";
import { Waterfall } from "@/components/quant/waterfall";
import { WhyChanged } from "@/components/quant/why-changed";
import { LevelVerdicts } from "@/components/quant/level-verdicts";
import { LineActions } from "@/components/quant/line-actions";
import { CapCheck } from "@/components/quant/cap-check";
import { XrayViewer } from "@/components/insights/xray-viewer";
import { ProOnly } from "@/components/upgrade";
import { ForensicToggle } from "@/components/forensic-setting";
import { openAuditProof } from "@/components/quant/audit-proof-open";
import { FindingExtras } from "@/components/insights/finding-extras";
import { VendorMark } from "@/components/vendor-mark";
import { findingsForLine } from "@/lib/engagement";
import { track } from "@/lib/funnel";
import { PriceLock } from "@/components/price-lock";
import { play } from "@/lib/sound";
import { requestPaid } from "@/components/pay-guard";
import { InvoiceForensics } from "@/components/bill-forensics";
import { InvoiceVat, InvoiceTimeline } from "@/components/leverage-panel";
import { annualImpact, loopStage } from "@/lib/loop";
import { StarButton } from "@/components/pins";
import { ForensicPill, MathTrailBar } from "@/components/forensic-trail";
import { haptic } from "@/lib/celebrate";
import { disputeMessageText } from "@/lib/push-back";
import { triggerHaptic } from "@/lib/haptics";
import { copySensitive } from "@/lib/clipboard";
import { AiSecondOpinionCard } from "@/components/ai-second-opinion";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { subscribeLock, vaultEnabled } from "@/lib/data/vault-session";
import { CiteChips, useSourceJump } from "@/components/citations";
import { CatchBoard, CatchTag } from "@/components/catch-board";
import { anchorFor, citationsFor } from "@/lib/citations";
import { AnimatePresence, motion } from "framer-motion";
import { Check, CheckCircle2, ChevronDown, HeartPulse, Microscope, ChevronLeft, FileSearch, History, MailPlus, Trash2, TriangleAlert } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { LineDiffCard } from "@/components/line-diff-card";
import { RULE_META } from "@/lib/audit/engine";
import { explainFinding } from "@/lib/finding-explain";
import { useAudited } from "@/lib/data/hooks";
import { LikelyReal, OutcomeHint, RememberSuggestion } from "@/components/smart-hints";
import { nextAction } from "@/lib/recovery";
import { closureOf, effectiveClassification, findingTotals, invoiceExposure, isOpen, paymentStatusAt, today } from "@/lib/data/selectors";
import { actions, useAppState } from "@/lib/data/store";
import { fmtDate, STATUS_LABEL } from "@/lib/format";
import { cn } from "@/lib/cn";
import { VendorMemoryNote } from "@/components/case-proofs";
import { FindingRecords, MoneyTrail } from "@/components/money-trail";
import { DisputeHistoryCue, VoidedRefundCue } from "@/components/dispute-history-cue";
import { extractionInfo, filled, findingBasis, findingGuide, isSimulated, joinList, uncertainFieldLabels } from "@/lib/evidence";
import { MEDICAL_CHECKLIST, MEDICAL_INTRO, MEDICAL_TITLE } from "@/lib/medical";
import { ruleCoverage } from "@/lib/coverage";
import { billCoverage } from "@/lib/bill-coverage";
import { proofFor, varianceLine } from "@/lib/proof";
import { CopyProof } from "@/components/copy-proof";
import type { AuditFinding, FindingDecision, Invoice } from "@/lib/types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DisputeKitEditor } from "@/components/dispute-kit";
import { ShortPayCard } from "@/components/short-pay-card";
import { ContinueFromData } from "@/components/continue-on";
import { EscalationGenerator } from "@/components/domain/escalate";
import { BillLab } from "@/components/parity/bill-lab";
import { ThreeWayPanel } from "@/components/domain/three-way-panel";
import { LineEditor } from "@/components/pro/line-editor";
import { ApprovedPanel } from "@/components/pro/approved-panel";
import { WhatIf } from "@/components/domain/what-if";
import { QuantPanel } from "@/components/quant/quant-panel";
import { OPEN_AUDIT_PROOF } from "@/components/quant/audit-proof-open";
import { FindingTelemetry } from "@/components/quant/telemetry";
import { RateCapInput } from "@/components/quant/limited-fix";
import { SplitBill } from "@/components/split-bill";
import { SnoozeControl } from "@/components/snooze";
import { BillDiff, CostBar, ReceiptPreview } from "@/components/bill-visuals";
import { ConversionCharged, CorrectFigures, EarlierReadNotice, EvidenceDownload, FindingKeys, PartialPayment, PinnedRate, PromoPanel, RetentionPanel, VoidBill } from "@/components/bill-tools";
import { MedicalTracker } from "@/components/medical-tracker";
import { IntegritySeal } from "@/components/integrity-seal";
import { verifyInvoiceIntegrity } from "@/lib/invoice-integrity";
import { InlineValue } from "@/components/inline-edit";
import { CreditTracker, LinkedCredits } from "@/components/credit-tracker";
import { Button, Card, ClassBadge, Disclosure, EmptyState, LinkButton, Modal, MotionBlock, PageHeader, Reveal, Pill, SectionHeader, SeverityPill, SPRING } from "@/components/ui";
import { vendorHref } from "@/lib/private-ref";

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="min-w-0"><dt className="eyebrow">{label}</dt><dd className="num mt-1 min-w-0 break-words text-sm font-semibold">{children}</dd></div>
);

/** Itemised bills longer than this show their first rows and a "Show all" button, so a 400-line hospital bill does not put 400 rows in the page at once. */
const LINE_WINDOW = 60;

export function InvoiceDetail({ id }: { id: string }) {
  const { state, audits } = useAudited();
  const router = useRouter();
  const business = useBusinessTools();
  const forensic = useForensic();
  const inv = state.invoices.find((i) => i.id === id);
  const audit = inv ? audits[inv.id] : undefined;
  const [asked, setNoteFor] = useState<AuditFinding[] | null | undefined>(undefined);
  const wantsNote = useSearchParams().get("dispute") === "1"; // "New dispute" links open the note straight away
  const [confirmDelete, setConfirmDelete] = useState(false);
  const wantsProof = useSearchParams().get("proof") === "1";
  const [moreChoice, setMoreOpen] = useState<boolean | null>(wantsProof || null); // the audit-proof links and palette commands open it, since the proof lives inside
  const [seenProof, setSeenProof] = useState(wantsProof); // a link to the proof from this same bill: adjusted while rendering, not in an effect
  if (wantsProof !== seenProof) { setSeenProof(wantsProof); if (wantsProof) setMoreOpen(true); }
  const moreOpen = moreChoice ?? state.settings.details === "open"; // their own tap wins over the setting
  const [mountedMore, setMountedMore] = useState(moreOpen); // some twenty tools live in there: none is worked out until it is first opened
  if (moreOpen && !mountedMore) setMountedMore(true);
  useEffect(() => { const show = () => setMoreOpen(true); window.addEventListener(OPEN_AUDIT_PROOF, show); return () => window.removeEventListener(OPEN_AUDIT_PROOF, show); }, []);
  const [tab, setTab] = useState("findings");
  const [activeLine, setActiveLine] = useState<string | null>(null); // the line being pointed at, mirrored on the original bill
  const [allLines, setAllLines] = useState(false); // long itemised bills render the first rows only, until asked
  const showLines = useCallback(() => { setTab("lines"); setAllLines(true); }, []); // a cited line can be past the first window
  useSourceJump(showLines);
  // Counts that someone saw a catch on their own bill. Only the step's name is ever sent, and only where the operator switched it on.
  const sawCatch = !!inv && inv.source !== "demo" && !isSimulated(inv) && !!audit?.findings.some((f) => !f.informational);
  useEffect(() => { if (sawCatch) track("saw_findings"); }, [sawCatch]);

  if (!inv || !audit) {
    return <Card><EmptyState icon={FileSearch} title="Invoice not found" action={<LinkButton href={billsListHref()}>Back to bills</LinkButton>}>It may have been deleted, or the demo data was reset.</EmptyState></Card>;
  }
  const simulated = isSimulated(inv);
  // Figures nobody has verified get no verdict: no price-change badges, trends, recovery estimates or AI opinion until the named fields are settled.
  const held = holdOf(inv) !== null;
  const deltas = simulated || held ? {} : lineDeltas(inv, audit.findings.filter((f) => isOpen(state, f, audits)));
  const cues = simulated ? {} : lineCues(inv, audit.findings.filter((f) => isOpen(state, f, audits)));
  const flaggedLines = new Set(inv.lineItems.filter((l) => findingsForLine(l, audit.findings).length > 0).map((l) => l.id));
  // Every row can be pointed at (not only flagged ones), and header figures use "field:<name>", so the original bill shows where each figure was read.
  const point = (id: string) => ({ onMouseEnter: () => setActiveLine(id), onClick: () => setActiveLine(id), onFocus: () => setActiveLine(id) });
  const integrityStatus = simulated ? null : verifyInvoiceIntegrity(inv);
  const open = audit.findings.filter((f) => isOpen(state, f, audits));
  const noteFor = asked === undefined ? (wantsNote && !simulated && open.length > 0 ? open : null) : asked;
  const limitedCount = ruleCoverage(inv, audit, state).filter((r) => r.status !== "ran").length;
  const cls = effectiveClassification(state, audit, audits);
  const paymentStatus = paymentStatusAt(inv);
  const m = (v: string) => formatMoney(v, inv.currency);
  const ok = !simulated && open.length === 0 && cls === "CLEAR";
  const exposure = invoiceExposure(open, inv.total);
  const nothingFound = !audit.findings.some((f) => !f.informational);
  const ed = (field: string, label: string, kind: "text" | "date" | "amount" | "currency", shown: ReactNode, pencilOnly?: boolean) => simulated ? shown : <InlineValue inv={inv} field={field} label={label} kind={kind} pencilOnly={pencilOnly}>{shown}</InlineValue>;
  const dispute = () => { for (const f of open) if (D(f.amountAtRisk).gt(0)) actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: inv.currency, notes: "" }); setNoteFor(open); };
  const biggest = open.filter((f) => !f.informational && D(f.amountAtRisk).gt(0)).sort((x, y) => D(y.amountAtRisk).comparedTo(D(x.amountAtRisk)))[0];
  const headline = !inv.isCredit && !simulated && !held && biggest && D(exposure).gt(0);
  const details = (
        <div>
      <Card className="mb-6 rounded-2xl p-5">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
          <Fact label="Vendor">{ed("vendorName", "vendor", "text", <Link href={vendorHref(inv.vendorId)} className="text-primary hover:underline">{inv.vendorName}</Link>, true)}</Fact>
          <Fact label="Invoice number">{ed("number", "invoice number", "text", inv.number)}</Fact>
          <Fact label="Invoice date"><span id={anchorFor.issue}>{ed("date", "invoice date", "date", fmtDate(inv.date))}</span></Fact>
          <Fact label="Due date"><span id={anchorFor.due}>{ed("dueDate", "due date", "date", fmtDate(inv.dueDate))}</span></Fact>
          <Fact label="Currency">{ed("currency", "currency", "currency", inv.currency)}</Fact>
          <Fact label={inv.isCredit ? "Credit amount" : "Total amount"} >{ed("total", "total", "amount", m(inv.total))}{inv.carriedDue && <span className="mt-1 block text-xs font-normal text-muted-foreground" data-testid="carried-over">This bill’s own charges. Its amount due also includes {m(inv.carriedDue)} carried over from an earlier bill.</span>}</Fact>
          <Fact label="Tax amount">{ed("taxAmount", "tax amount", "amount", m(inv.taxAmount))}{inv.taxRate ? ` (${inv.taxRate}%${inv.taxRateByUser ? ", entered by you" : ""})` : ""}{!inv.isCredit && !isSimulated(inv) && (inv.taxRateByUser || (!inv.taxRate && !inv.lineItems.some((l) => l.taxRate))) && <TaxRateInput inv={inv} />}</Fact>
          <Fact label="Payment status">{inv.isCredit ? <Pill tone="info">Not payable</Pill> : <span className="flex flex-wrap items-center gap-2"><Pill tone={paymentStatus === "paid" ? "ok" : paymentStatus === "overdue" ? "bad" : "neutral"}>{paymentStatus[0].toUpperCase() + paymentStatus.slice(1)}</Pill><Button size="sm" onClick={() => paymentStatus === "paid" ? actions.setInvoicePaymentStatus(inv.id, "unpaid") : requestPaid(inv.id)}>{paymentStatus === "paid" ? "Mark unpaid" : "Mark paid"}</Button></span>}</Fact>
        </dl>
        {inv.source !== "demo" && !inv.isCredit && !simulated && <BillCoding inv={inv} />}
        <BillOrigin inv={inv} />
        {inv.source === "demo" && <p className="mt-4 border-t border-line pt-3 text-xs text-muted-foreground">Demo invoice with a fictional vendor and amounts.</p>}
        {inv.source !== "demo" && <IntegritySeal invoice={inv} />}
      </Card>


      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <SectionHeader title="Line items" />
          <div className="px-6 pb-5 sm:hidden" data-testid="lines-mobile">
            <ul className="divide-y divide-[var(--hairline)]">
              {(allLines ? inv.lineItems : inv.lineItems.slice(0, LINE_WINDOW)).map((l) => {
                const flagged = findingsForLine(l, audit.findings).length > 0;
                return (
                  <li key={`m-${l.id}`} {...point(l.id)} className={cn("flex items-start justify-between gap-4 py-3.5", flagged && "-mx-3 rounded-xl bg-warn-bg/60 px-3")}>
                    <div className="min-w-0"><p className="font-medium">{l.description}{l.kind === "fee" && <Pill className="ml-2">Fee</Pill>}{flagged && <span className="sr-only"> (flagged)</span>}</p><p className="num mt-0.5 text-xs text-muted-foreground">{l.quantity} × {m(l.unitPrice)}</p>{deltas[l.id] && <DeltaBadge d={deltas[l.id]} className="mt-1.5" />}{cues[l.id] && <CuePills trap={cues[l.id].trap} refs={cues[l.id].refs} className="mt-1.5" />}</div>
                    <p className="num shrink-0 font-semibold">{m(l.total)}</p>
                  </li>
                );
              })}
            </ul>
            <dl className="num mt-2 space-y-1.5 border-t border-[var(--hairline)] pt-3 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd>{m(inv.subtotal)}</dd></div>
              {D(inv.discounts).gt(0) && <div className="flex justify-between"><dt className="text-muted-foreground">Discounts</dt><dd>−{m(inv.discounts)}</dd></div>}
              {D(inv.fees).gt(0) && <div className="flex justify-between"><dt className="text-muted-foreground">Fees</dt><dd>{m(inv.fees)}</dd></div>}
              <div className="flex justify-between"><dt className="text-muted-foreground">Tax</dt><dd>{m(inv.taxAmount)}</dd></div>
              <div className="flex justify-between pt-1 text-base font-semibold"><dt>Total</dt><dd>{m(inv.total)}</dd></div>
            </dl>
          </div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="stack-sm w-full text-sm md:min-w-[480px]">
              <thead className="border-b border-line-strong bg-canvas/60 text-left text-xs tracking-wider text-muted-foreground "><tr><th scope="col" className="px-5 py-2.5 font-medium">Description</th><th scope="col" className="px-3 py-2.5 text-right font-medium">Qty</th><th scope="col" className="px-3 py-2.5 text-right font-medium">Unit price</th><th scope="col" className="px-5 py-2.5 text-right font-medium">Total</th></tr></thead>
              <tbody className="divide-y divide-line">
                {(allLines ? inv.lineItems : inv.lineItems.slice(0, LINE_WINDOW)).map((l) => {
                  const flagged = findingsForLine(l, audit.findings).length > 0;
                  return (
                    <tr key={l.id} id={anchorFor.line(l.id)} {...point(l.id)} data-active-line={activeLine === l.id || undefined} className={cn(flagged && "bg-warn-bg/60 shadow-[inset_3px_0_0_var(--color-warn)]")}>
                      <td className="px-5 py-2.5">{l.description}{l.kind === "fee" && <Pill className="ml-2">Fee</Pill>}{flagged && <span className="sr-only"> (flagged)</span>}{deltas[l.id] && <DeltaBadge d={deltas[l.id]} className="mt-1.5" />}{cues[l.id] && <CuePills trap={cues[l.id].trap} refs={cues[l.id].refs} className="mt-1.5" />}</td>
                      <td data-label="Qty" className="num whitespace-nowrap px-3 py-2.5 text-right">{ed(`line:${l.id}:quantity`, `${l.description} quantity`, "amount", l.quantity)}</td><td data-label="Unit price" className="num whitespace-nowrap px-3 py-2.5 text-right">{ed(`line:${l.id}:unitPrice`, `${l.description} unit price`, "amount", m(l.unitPrice))}</td><td data-label="Total" className="num whitespace-nowrap px-5 py-2.5 text-right">{ed(`line:${l.id}:total`, `${l.description} line total`, "amount", m(l.total))}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="num border-t border-line text-sm">
                <tr><th scope="row" colSpan={3} className="px-5 pt-3 pb-1 text-right font-normal text-muted-foreground">Subtotal</th><td className="whitespace-nowrap px-5 pt-3 pb-1 text-right">{m(inv.subtotal)}</td></tr>
                {D(inv.discounts).gt(0) && <tr><th scope="row" colSpan={3} className="px-5 py-1 text-right font-normal text-muted-foreground">Discounts</th><td className="whitespace-nowrap px-5 py-1 text-right">−{m(inv.discounts)}</td></tr>}
                {D(inv.fees).gt(0) && <tr><th scope="row" colSpan={3} className="px-5 py-1 text-right font-normal text-muted-foreground">Fees</th><td className="whitespace-nowrap px-5 py-1 text-right">{m(inv.fees)}</td></tr>}
                <tr><th scope="row" colSpan={3} className="px-5 py-1 text-right font-normal text-muted-foreground">Tax</th><td className="whitespace-nowrap px-5 py-1 text-right">{m(inv.taxAmount)}</td></tr>
                <tr id={anchorFor.total} {...point("field:total")}><th scope="row" colSpan={3} className="px-5 pt-1 pb-3 text-right font-semibold">Total</th><td className="whitespace-nowrap px-5 pt-1 pb-3 text-right font-semibold">{m(inv.total)}</td></tr>
              </tfoot>
            </table>
          </div>
          {!allLines && inv.lineItems.length > LINE_WINDOW && <div className="border-t border-line px-5 py-3"><button type="button" onClick={() => setAllLines(true)} className="min-h-11 cursor-pointer text-sm font-medium text-primary hover:underline">Show all {inv.lineItems.length} lines</button></div>}
        </Card>

        <Card>
          <SectionHeader title="Historical comparison" description={`Net charge before fees and tax`} />
          {simulated ? (
            <EmptyState icon={History} title="Not available for demo examples">This example uses made-up figures, so it cannot show a meaningful price comparison.</EmptyState>
          ) : audit.comparison.sampleSize === 0 || !audit.comparison.reliable ? (
            <p className="px-5 py-4 text-sm text-muted-foreground">Add 2+ invoices from this vendor to unlock price trends.</p>
          ) : (
            <dl className="divide-y divide-line text-sm">
              {([
                ["This invoice", audit.comparison.current], ["Previous invoice", audit.comparison.previous],
                ["Historical average", audit.comparison.average], ["Rolling 3-month average", audit.comparison.avg3m], ["Rolling 6-month average", audit.comparison.avg6m],
              ] as const).map(([k, v]) => <div key={k} className="flex justify-between px-5 py-2.5"><dt className="text-muted-foreground">{k}</dt><dd className="num font-medium">{v ? m(v) : "—"}</dd></div>)}
              <div className="flex justify-between bg-canvas px-5 py-3"><dt className="text-muted-foreground">Change vs {audit.comparison.baselineLabel}</dt><dd className="num font-semibold">{audit.comparison.absDiff ? `${formatMoney(audit.comparison.absDiff, inv.currency, { signed: true })} (${Number(audit.comparison.pctDiff) > 0 ? "+" : ""}${audit.comparison.pctDiff}%)` : "—"}</dd></div>
              <p className="px-5 py-3 text-xs text-muted-foreground">Based on {audit.comparison.sampleSize} earlier invoice{audit.comparison.sampleSize === 1 ? "" : "s"}. Under 5% is treated as normal variation; the thresholds can be tuned in Settings.</p>
            </dl>
          )}
        </Card>
      </div>
      {!simulated && <LineDiffCard inv={inv} />}
        </div>
  );

  return (
    <>
      <p className="-mt-2 mb-4 text-sm"><Link href={billsListHref()} className="inline-flex min-h-11 items-center gap-0.5 rounded-full bg-card pr-3 pl-2 text-xs text-foreground ring-1 ring-border transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-ring"><ChevronLeft className="size-3.5" aria-hidden />Bills</Link></p>
      <PageHeader
        title={<span className="flex items-center gap-3"><VendorMark name={inv.vendorName} className="size-14 bg-accent text-lg ring-4 ring-card" /><span className="min-w-0"><span className="block">{inv.vendorName}<span aria-hidden className="ml-1.5 align-super text-[0.5em] text-primary">✦</span></span>{inv.number.trim() && <><span className="sr-only">, invoice </span><span className="mt-1.5 flex w-fit items-center gap-1 rounded-full bg-accent px-3 py-1 font-sans text-xs font-semibold tracking-normal text-accent-foreground"><span aria-hidden className="text-primary">#</span>{inv.number}</span></>}{integrityStatus === false && <span className="mt-1.5 block"><Pill tone="warn">Bill changed since capture</Pill></span>}</span></span>}
        description={inv.isCredit ? "Credit note, money owed to you, not a bill to pay" : cls === "CLEAR" ? (audit.findings.some((f) => !f.informational) ? "All findings are resolved or dismissed." : audit.findings.length ? "Nothing wrong found. One check could not run: see the notice below."  : "Everything looks consistent with the checks we ran. That is not a guarantee.") : undefined}
        actions={<>
          <span className="max-sm:hidden">{inv.isCredit ? <Pill tone="info">Credit note</Pill> : isSimulated(inv) ? <Pill tone="bad">Simulated, not your bill</Pill> : null /* the verdict card below already says it */}</span>
          {!inv.isCredit && !isSimulated(inv) && closureOf(state, inv.id).length > 0 && <ul role="status" data-testid="closure-blocks" className="w-full list-disc rounded-xl bg-warn-bg py-2 pr-3 pl-7 text-sm text-warn">{closureOf(state, inv.id).map((r) => <li key={r}>{r}</li>)}</ul>}
          {!inv.isCredit && !isSimulated(inv) && <SplitBill inv={inv} checked={ok} />}
          <StarButton type="invoice" id={inv.id} name={`${inv.vendorName} ${inv.number}`.trim()} />
          <Button variant="secondary" className="text-bad" onClick={() => setConfirmDelete(true)} aria-label="Delete invoice"><Trash2 className="size-4" aria-hidden /></Button>
        </>}
      />

      {!inv.isCredit && <SourceNotice inv={inv} />}
      {!simulated && <ReconciliationBanner inv={inv} onFix={showLines} />}
      {!simulated && !inv.isCredit && <DisputeRange state={state} inv={inv} />}
      {/* The answer first: how much, why, and the note. Never for figures nobody has verified. */}
      {headline && (
        <section aria-label="What this may cost you" data-testid="headline-catch" className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-warn-line bg-warn-bg/50 p-5 sm:p-6">
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-sm font-medium text-muted-foreground">Possibly overcharged by</p>
            <p className="num text-4xl font-semibold tracking-tight text-warn">{m(exposure.toFixed(2))}</p>
            <p className="mt-1 text-sm text-muted-foreground">{biggest.title}</p>
          </div>
          <Button variant="primary" className="min-h-11 w-full sm:w-fit" onClick={dispute}><MailPlus className="size-4" aria-hidden />Ask for {m(exposure.toFixed(2))} back</Button>
        </section>
      )}
      {!inv.isCredit && !simulated && <EarlierReadNotice inv={inv} />}
      {!inv.isCredit && !simulated && inv.voided && <VoidedRefundCue inv={inv} />}
      {!inv.isCredit && inv.medical && <MedicalNotice />}
      <div className="mt-3 flex flex-wrap items-start justify-center gap-2 empty:hidden">
        {!inv.isCredit && inv.medical && !simulated && !held && <DentalCheck key={`dc-${inv.id}`} inv={inv} />}
        {!inv.isCredit && !inv.medical && !simulated && <CoverDate key={`cv-${inv.id}`} invoiceId={inv.id} />}
        {!inv.isCredit && !inv.voided && !simulated && !held && ok && isVerified(inv) && paymentStatus !== "paid" && <PayQr key={`qr-${inv.id}`} inv={inv} />}
      </div>
      {inv.isCredit ? (<>
      <div role="status" className="mb-4 rounded-xl border border-border bg-muted/50 px-4 py-3 text-sm"><strong>Credit note.</strong> This records money owed to you. It is not a bill to pay and is not audited as an invoice.</div>
      <CreditTracker credit={inv} />
      {details}
      </>) : (
      <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="gap-4">
      <TabsList variant="line" className="group-data-horizontal/tabs:h-11"><TabsTrigger value="findings">Findings</TabsTrigger><TabsTrigger value="lines">Line items</TabsTrigger><TabsTrigger value="notes">Medical &amp; notes</TabsTrigger></TabsList>
      <TabsContent value="findings" keepMounted>
      {simulated ? (
        <motion.section aria-label="Verdict" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} className="mb-4 rounded-xl border border-warn-line bg-warn-bg/50 p-4 sm:p-6">
          <p className="flex items-center gap-2 font-heading text-lg font-semibold text-warn"><TriangleAlert className="size-6 shrink-0" aria-hidden />Demo example: not an audit of your bill</p>
          <p className="mt-2 text-sm text-muted-foreground">Overbill did not read your file, so there is no real result. The findings below only show what a check looks like on made-up figures. They are not counted in your totals, and you cannot dispute or track them.</p>
        </motion.section>
      ) : null}
      {nothingFound && !simulated && !inv.isCredit && <NextSteps asked={!!headline} inv={inv} open={open} exposure={exposure.toFixed(2)} ok={ok} paid={paymentStatus === "paid"} money={m} onDispute={dispute} onPaid={() => requestPaid(inv.id)} />}
      <section aria-labelledby="findings-h" className="mb-4">
        <h2 id="findings-h" className="sr-only">Findings</h2>
        {audit.findings.length === 0 ? (
          <><p className="flex items-start gap-2 rounded-xl border border-border/50 bg-muted/60 px-4 py-3 text-sm text-muted-foreground"><Check className="mt-0.5 size-4 shrink-0" aria-hidden /><span><strong className="font-semibold text-foreground">No findings.</strong> That is not proof the invoice is right. Compare it with your contract or order if something feels off.</span></p>
          </>
        ) : (
          <div className="space-y-4">{audit.findings.map((f, i) => <MotionBlock key={f.id} i={i}><div data-finding={simulated ? undefined : f.id} tabIndex={-1} className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"><FindingCard f={f} inv={inv} only={audit.findings.filter((x) => !x.informational).length === 1} simulated={simulated} onNote={() => setNoteFor([f])} /></div></MotionBlock>)}</div>
        )}
      </section>
      {/* A clean first bill is not a dead end: a notice that only says a check could not run must not hide the way on. */}
      {!simulated && !inv.isCredit && inv.source !== "demo" && !audit.findings.some((f) => !f.informational) && <div className="mb-4"><FirstBillHelp inv={inv} /></div>}
      {!nothingFound && !simulated && !inv.isCredit && <NextSteps asked={!!headline} inv={inv} open={open} exposure={exposure.toFixed(2)} ok={ok} paid={paymentStatus === "paid"} money={m} onDispute={dispute} onPaid={() => requestPaid(inv.id)} />}
      {/* Only for the person's own bills with verified figures: a price is never locked from a made-up or unread one. */}
      {!simulated && !inv.isCredit && !held && !inv.voided && !inv.medical && inv.source !== "demo" && <PriceLock key={inv.id} inv={inv} findings={audit.findings} />}
      {!simulated && !inv.isCredit && <><DisputeHistoryCue inv={inv} /><MoneyTrail inv={inv} /><VendorMemoryNote vendorId={inv.vendorId} currency={inv.currency} /></>}
      <LinkedCredits bill={inv} />
      {/* Outside "More details": its keyboard shortcuts must work from the moment the bill is open. */}
      {!simulated && audit.findings.length > 0 && <FindingKeys inv={inv} />}
      {!simulated && !inv.isCredit && <div className="mb-4 rounded-xl border border-[var(--card-edge)] bg-card" data-testid="forensic-setting"><ForensicToggle onOn={() => {
        setMoreOpen(true);
        openAuditProof();
        setTimeout(() => document.getElementById("forensic-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
      }} /></div>}
      <details className="mb-4" data-testid="more-details" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary className="flex min-h-12 cursor-pointer items-center rounded-xl border border-[var(--card-edge)] bg-card px-5 text-sm font-semibold">More details<span className="ml-2 font-normal text-muted-foreground">totals, proof, tools</span></summary>
        {mountedMore && <div className="mt-3">
      {!simulated && !inv.isCredit && open.length > 0 && <SnoozeControl className="mb-4" itemKey={`inv:${inv.id}`} dueDate={inv.dueDate} what="this review" />}
      {business && !simulated && audit.findings.length > 1 && <CatchBoard findings={open} currency={inv.currency} />}
      {!simulated && !inv.isCredit && <CostBar bills={[inv]} atRisk={() => exposure} />}
      {!simulated && !inv.isCredit && <BillDiff inv={inv} />}
      {!simulated && !inv.isCredit && !held && <WhyChanged inv={inv} invoices={state.invoices.filter(isVerified)} />}
      {business && !simulated && !inv.isCredit && !inv.voided && !held && <LevelVerdicts inv={inv} />}
      {!simulated && !inv.isCredit && <VoidBill inv={inv} others={state.invoices} />}
      {!simulated && !inv.isCredit && !inv.voided && (inv.paidAmount ? <PartialPayment key={inv.paidAmount} inv={inv} exposure={exposure.toFixed(2)} /> : inv.paymentStatus !== "paid" && <ProOnly feature="part-pay" className="mb-4"><PartialPayment key="none" inv={inv} exposure={exposure.toFixed(2)} /></ProOnly>)}
      {!simulated && <Totals findings={audit.findings} inv={inv} />}
      {!simulated && !inv.isCredit && <TotalProofCard inv={inv} findings={audit.findings} />}
      {!simulated && !inv.isCredit && <Disclosure className="mb-4" title="Which checks ran" subtitle={limitedCount ? `${limitedCount} limited or off: fix them here` : "Coverage and the optional AI second opinion"}>
      {!inv.isCredit && !simulated && <Coverage inv={inv} />}
      {!inv.isCredit && !simulated && !held && (inv.medical ? <p className="border-t border-line pt-3 text-sm text-muted-foreground">AI second opinion is switched off for medical bills, so health information never leaves this device.</p> : <AiSecondOpinionCard invoice={inv} />)}
      </Disclosure>}
      {business && !simulated && !inv.isCredit && <InvoiceForensics inv={inv} />}
      {!simulated && !inv.isCredit && <InvoiceVat inv={inv} />}
      {business && !simulated && !inv.isCredit && <><WhatIf key={`wi-${inv.id}`} inv={inv} /><ThreeWayPanel inv={inv} /><ApprovedPanel key={`ap-${inv.id}`} inv={inv} /><PayloadPanel key={`pl-${inv.id}`} inv={inv} /><LineEditor key={`le-${inv.id}`} inv={inv} /><EscalationGenerator key={`es-${inv.id}`} inv={inv} open={open} /><ShortPayCard key={`sp-${inv.id}`} inv={inv} /><InvoiceTimeline inv={inv} /></>}
      {business && !simulated && !inv.isCredit && <BillLab key={`lab-${inv.id}`} inv={inv} />}
      {(forensic || wantsProof) && <div id="forensic-panel" className="scroll-mt-20"><ProOnly feature="forensics" className="mb-4"><QuantPanel inv={inv} invoices={state.invoices} settings={state.settings} open={open} /></ProOnly></div>}
      {!simulated && !inv.isCredit && !held && <>{business && <div className="mt-4"><Waterfall inv={inv} atRisk={exposure.toFixed(2)} /></div>}<div className="mt-4"><ProOnly feature="line-decide"><LineActions inv={inv} findings={open} /></ProOnly></div>{business && <><XrayViewer inv={inv} findings={open} /><Scenarios inv={inv} /></>}</>}
        </div>}
      </details>
      </TabsContent>
      <TabsContent value="lines" keepMounted>
      {!simulated && !inv.isCredit && flaggedLines.size > 0 && <BillDocument key={`doc-${inv.id}`} inv={inv} flagged={flaggedLines} active={activeLine} visible={tab === "lines"} />}
      {!simulated && <ReceiptPreview inv={inv} atRisk={exposure} />}
      {!simulated && <CorrectFigures key={inv.id} inv={inv} />}
      {!simulated && <PinnedRate key={`fx-${inv.id}-${inv.fx?.rate ?? ""}-${inv.fx?.settledRate ?? ""}`} inv={inv} />}
      {!simulated && !inv.isCredit && <PromoPanel key={`promo-${inv.id}-${inv.promo?.ends ?? ""}`} inv={inv} />}
      {!simulated && !inv.isCredit && <RetentionPanel key={`ret-${inv.id}-${inv.retention?.amount ?? ""}-${inv.retention?.releasedAmount ?? ""}`} inv={inv} />}
      {!simulated && !inv.isCredit && <ConversionCharged key={`fc-${inv.id}-${inv.fxCharged?.rate ?? ""}-${inv.fxCharged?.refRate ?? ""}`} inv={inv} />}
      {details}
      </TabsContent>
      <TabsContent value="notes" keepMounted className="space-y-4">
      {inv.medical && !isSimulated(inv) && <MedicalTracker inv={inv} />}
      {inv.medical && !isSimulated(inv) && !held && <CapCheck key={inv.id} inv={inv} />}
      {inv.medical && !isSimulated(inv) && <p className="text-xs text-muted-foreground">Not a medical bill? <button type="button" onClick={() => actions.setMedical(inv.id, false)} className="min-h-9 cursor-pointer font-medium text-foreground underline underline-offset-2">Remove the medical label</button>. Your notes are kept if you mark it again.</p>}
      {!inv.medical && !isSimulated(inv) && <p className="text-sm text-muted-foreground">Is this a medical bill? <button type="button" onClick={() => actions.setMedical(inv.id, true)} className="min-h-9 cursor-pointer font-medium text-foreground underline underline-offset-2">Mark it as medical</button> for extra checks.</p>}
      {isSimulated(inv) && <p className="text-sm text-muted-foreground">Not available for demo examples.</p>}
      </TabsContent>
      </Tabs>
      )}

      <Modal open={noteFor !== null} onClose={() => setNoteFor(null)} title="Dispute or clarification note" wide>
        {noteFor?.some((f) => state.recovery.some((r) => r.findingId === f.id)) && <p className="mb-3 text-sm text-muted-foreground">Tracked in <Link href="/disputes" className="font-medium text-primary hover:underline">Disputes</Link> as flagged. Nothing has been sent.</p>}
        {noteFor && <DisputeKitEditor key={noteFor.map((f) => f.id).join()} inv={inv} findings={noteFor} onDone={() => setNoteFor(null)} />}
      </Modal>
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete this invoice?">
        <p className="text-sm text-muted-foreground">This removes the invoice and its findings. Disputes are kept.</p>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setConfirmDelete(false)}>Cancel</Button><Button variant="danger" onClick={() => { actions.deleteInvoice(inv.id); router.push("/invoices"); }}>Delete invoice</Button></div>
      </Modal>
    </>
  );
}

/** One bill from a vendor has no history to be compared with, so the strongest checks cannot run yet. Say so, and offer the two things that fix it. */
function FirstBillHelp({ inv }: { inv: Invoice }) {
  const { invoices, vendors } = useAppState();
  const vendor = vendors.find((v) => v.id === inv.vendorId);
  if (!vendor || vendor.expectedAmount || invoices.some((i) => i.id !== inv.id && i.vendorId === inv.vendorId && !i.isCredit)) return null;
  return (
    <div data-testid="first-bill-help" className="mt-3 rounded-xl border border-border bg-card p-4 text-sm">
      <p className="font-semibold">What did you agree to pay {inv.vendorName}?</p>
      <p className="mt-1 text-muted-foreground">This is your first bill from them, so we can’t tell yet if the price is too high. Enter what you expected, or add an earlier bill to compare.</p>
      <LinkButton href="/invoices/new" variant="secondary" size="sm" className="mt-3 flex min-h-11 w-fit">Add an earlier bill</LinkButton>
      <RateCapInput inv={inv} />
    </div>
  );
}

/** After the findings: acting on what you were just shown. Every step is optional, and none of them gates the result above. */
function NextSteps({ asked, inv, open, exposure, ok, paid, money, onDispute, onPaid }: { /** The headline above already holds the dispute button. */ asked: boolean; inv: Invoice; open: AuditFinding[]; exposure: string; ok: boolean; paid: boolean; money: (v: string) => string; onDispute: () => void; onPaid: () => void }) {
  const locked = useSyncExternalStore(subscribeLock, vaultEnabled, () => false);
  const stake = D(exposure).gt(0);
  return (
    <section aria-label="Next steps" data-testid="next-steps" className="mb-4 flex flex-col gap-3 rounded-xl border border-[var(--card-edge)] bg-card p-5 sm:p-6">
      <h2 className="font-heading text-base font-semibold tracking-tight">What to do</h2>
      <div className="flex flex-wrap items-center gap-2">
        {open.length > 0 ? (
          asked ? null : <Button variant="primary" className="w-full sm:w-fit" onClick={onDispute}><MailPlus className="size-4" aria-hidden />{stake ? `Ask for ${money(exposure)} back` : "Draft a question to the vendor"}</Button>
        ) : ok && !paid ? (<>
          <p className="w-full text-sm">Nothing to dispute. If this is what you ordered, pay it. That is not a guarantee.</p>
          <LinkButton href="/pay-run" onClick={() => play("stamp")} variant="primary" className="detent w-full sm:w-fit"><CheckCircle2 className="size-4" aria-hidden />Go to bills to pay</LinkButton>
        </>) : (
          <p className="text-sm text-muted-foreground">{ok ? "Already paid. Nothing more to do." : "All findings are resolved or dismissed."} Not a guarantee. Open a finding’s proof to see what was checked.</p>
        )}
        {!paid && open.length > 0 && <Button variant="secondary" className="w-full sm:w-fit" onClick={onPaid}>Mark paid anyway</Button>}
      </div>
      <EvidenceDownload inv={inv} findings={open.filter((f) => !f.informational)} />
      {open.length === 0 && <ContinueFromData ctx={{ invoiceId: inv.id, limit: 1 }} title={paid ? "Done here. Where to next" : "Where to next"} className="max-w-none" />}
      <p className="text-sm text-muted-foreground">{locked
        ? "Saved on this device and encrypted with your lock."
        : <>Saved on this device only, and not encrypted. <Link href="/settings?tab=privacy" className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline">Protect it with the lock</Link> or <Link href="/data" className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline">download a backup</Link>.</>}</p>
    </section>
  );
}

/** Open against closed money on this bill, recalculated from the decisions on every change. */
function Totals({ findings, inv }: { findings: AuditFinding[]; inv: Invoice }) {
  const { state, audits } = useAudited();
  const t = findingTotals(state, findings, inv.total, audits);
  if (!t.resolvedCount && !t.dismissedCount) return null;
  const part = (label: string, n: number, v: typeof t.open) => <li>{label} ({n}): <strong className="num text-ink">{formatMoney(v, inv.currency)}</strong></li>;
  return <ul aria-label="Finding totals" className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">{part("Open", t.openCount, t.open)}{part("Resolved", t.resolvedCount, t.resolved)}{part("Dismissed", t.dismissedCount, t.dismissed)}</ul>;
}

/** For bills that state no tax rate: the person can supply one, and remove it again. */
function TaxRateInput({ inv, label = "Tax rate in percent" }: { inv: Invoice; label?: string }) {
  const [v, setV] = useState(inv.taxRateByUser ? inv.taxRate ?? "" : "");
  const [error, setError] = useState("");
  return (
    <form className="mt-1 flex flex-wrap items-center gap-2 font-normal" onSubmit={(e) => { e.preventDefault(); setError(actions.setInvoiceTaxRate(inv.id, v) ?? ""); }}>
      <input aria-label={label} inputMode="decimal" placeholder="Rate %" value={v} onChange={(e) => setV(e.target.value)} className="h-9 w-20 rounded-xl border bg-canvas px-2 text-sm" />
      <Button size="sm" onClick={(e) => (e.currentTarget.closest("form") as HTMLFormElement).requestSubmit()}>Save rate</Button>
      {error && <span role="alert" className="text-xs text-bad">{error}</span>}
    </form>
  );
}

/** What each check could and could not look at on this bill, so "nothing found" is read for what it is. */
function Coverage({ inv }: { inv: Invoice }) {
  const { state, audits } = useAudited();
  const audit = audits[inv.id];
  if (!audit) return null;
  const cov = billCoverage(inv, audit, state), rows = cov.rules;
  return (
    <div>
      <p className="text-sm font-semibold" data-testid="bill-coverage">{cov.needs.length || cov.off ? cov.line : `All ${rows.length} checks had what they needed`}</p>
      {cov.needs.filter((n) => !rows.some((r) => r.name === n.label)).map((n) => <p key={n.label} className="mt-1 text-xs text-muted-foreground"><span className="font-medium text-foreground">Needs input: {n.label}.</span> {n.why}{n.fix && <> <Link href={n.fix.href} className="underline">{n.fix.label}</Link></>}</p>)}
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
            <span className="min-w-0"><span className="font-medium">{r.name}</span>{r.why && <span className="mt-0.5 block text-xs text-muted-foreground">{r.why}</span>}{r.fix && <LinkButton href={r.fix.href} size="sm" className="mt-2 flex min-h-11 w-fit">{r.fix.label}</LinkButton>}{r.status === "limited" && r.id === "tax" && !inv.taxRate && <TaxRateInput inv={inv} label="Tax rate for this check, in percent" />}{r.status === "limited" && r.id === "contract_rate" && <RateCapInput inv={inv} />}</span>
            <Pill tone={r.status === "ran" ? "ok" : "warn"}>{r.status === "ran" ? "Checked" : r.status === "off" ? "Off" : "Limited"}</Pill>
          </li>
        ))}
      </ul>
      <p className="border-t border-line pt-3 text-xs text-muted-foreground">&ldquo;Nothing flagged&rdquo; means no anomalies were found by the checks that could run. It does not mean the bill is correct.</p>
    </div>
  );
}

const moneyOf = (t: string) => {
  if (!/[€$£¥]|\b[A-Z]{3}\b/.test(t)) return null;
  const m = t.match(/-?\d[\d.,\s]*\d|-?\d/); if (!m) return null;
  let n = m[0].replace(/\s/g, "");
  const c = n.lastIndexOf(","), d = n.lastIndexOf(".");
  n = c > d ? n.replace(/\./g, "").replace(",", ".") : n.replace(/,/g, "");
  const v = Number(n); return Number.isFinite(v) && v > 0 ? v : null;
};

/** Expected vs billed as one bar: the shared part muted, the excess in the finding's colour. Hidden when the figures are not money. */
/** True when the two amounts can be drawn side by side, which then says the difference by itself. */
function barred(f: AuditFinding) {
  const exp = moneyOf(f.expected), act = moneyOf(f.actual);
  return exp !== null && act !== null && exp !== act;
}

function ComparisonBar({ f, tone }: { f: AuditFinding; tone: "warn" | "bad" | "ok" }) {
  if (!barred(f)) return null;
  const exp = moneyOf(f.expected)!, act = moneyOf(f.actual)!;
  const max = Math.max(exp, act), shared = (Math.min(exp, act) / max) * 100, excess = (Math.abs(act - exp) / max) * 100;
  return (
    <div className="mt-4" role="img" aria-label={`Expected ${f.expected}, billed ${f.actual}`}>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted">
        <motion.div className="h-full bg-primary/50" initial={{ width: 0 }} animate={{ width: `${shared}%` }} transition={SPRING} />
        <motion.div className={cn("h-full", act > exp ? (tone === "bad" ? "bg-bad" : tone === "ok" ? "bg-ok" : "bg-warn") : "bg-ok")} initial={{ width: 0 }} animate={{ width: `${excess}%` }} transition={{ ...SPRING, delay: 0.05 }} />
      </div>
      <div className="num mt-1.5 flex justify-between gap-3 text-xs text-muted-foreground"><span>Expected <strong className="font-semibold text-foreground">{f.expected}</strong></span><span>Billed <strong className="font-semibold text-foreground">{f.actual}</strong></span></div>
    </div>
  );
}

/** The arithmetic behind a flagged amount, line by line, so it can be redone with a calculator. */
function ProofBreakdown({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  const p = proofFor(f, inv);
  return (
    <section aria-label="How this amount was worked out" data-testid="proof-breakdown" className="rounded-lg border border-border/50 bg-card/70 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2"><h4 className="eyebrow">How the amount is worked out</h4><CopyProof f={f} inv={inv} /></div>
      <p className="num mt-1 font-medium" data-testid="variance-line">{varianceLine(f, inv)}</p>
      <dl className="mt-1.5 divide-y divide-border/50">
        {p.rows.map((r) => <div key={r.label} className="flex justify-between gap-3 py-1"><dt className="text-muted-foreground">{r.label}</dt><dd className={cn("num", r.role === "result" && "font-semibold")}>{r.value}</dd></div>)}
      </dl>
      <p className="mt-1.5 text-xs text-muted-foreground">{p.atStakeNote}{p.reconciles === false && <span className="font-medium text-warn"> The stated difference does not match this subtraction: check the evidence before relying on it.</span>}</p>
      <p className="mt-1 text-xs text-muted-foreground">{p.basis}</p>
    </section>
  );
}

function FindingCard({ f, inv, onNote, simulated, only }: { f: AuditFinding; inv: Invoice; onNote: () => void; simulated?: boolean; /** The bill has just this one thing to query, so the page's own dispute button already covers it. */ only?: boolean }) {
  const guide = findingGuide(f, inv);
  const why = explainFinding(f, (id) => RULE_META.find((r) => r.id === id)?.name ?? id, inv.currency);
  const { state, audits } = useAudited();
  const sp = useSearchParams();
  const [toggled, setExpanded] = useState<boolean | null>(null);
  const requested = sp.get("finding");
  useEffect(() => {
    if (requested !== f.id) return;
    const next = new URLSearchParams(window.location.search);
    next.set("finding", findingRef(f.id));
    window.history.replaceState(null, "", `${window.location.pathname}?${next}`);
  }, [requested, f.id]);
  const expanded = toggled ?? (requested ? isFindingRef(requested, f.id) : false); // collapsed by default: headline, euro difference and bar read in three seconds // open the finding you came for, else the first open one; the user can still collapse it
  const decision = state.decisions[f.id] ?? "open";
  const [asking, setAsking] = useState(false);
  
  const [reason, setReason] = useState("");
  const decide = (to: FindingDecision, why?: string) => { haptic(to === "confirmed" ? [14, 40, 14] : 8); actions.decideWithUndo(f.id, to, why); setAsking(false); setReason(""); };
  const savedReason = state.decisionReasons?.[f.id];
  const record = state.recovery.find((r) => r.findingId === f.id);
  const dismissed = !isOpen(state, f, audits);
  const suppressed = dismissed && !state.decisions[f.id] && isOpen(state, f); // hidden only because an identical fee was dismissed
  const panel = `finding-${f.id.replace(/[^a-z0-9]/gi, "-")}`;
  const stage = loopStage(record, decision);
  const yearly = annualImpact(f, inv, state.invoices);
  // Fixed = the money is back (credited or refunded) or the vendor put it right. The whole card says so, in green, instead of staying red.
  const fixed = !f.informational && (stage === 2 || decision === "resolved");

  return (
    <Card data-fixed={fixed || undefined} className={cn("overflow-hidden rounded-xl", fixed && "bg-ok-bg/40 ring-1 ring-ok-line", dismissed && !fixed && !f.informational && "opacity-70")}>
      <div className="p-5 sm:p-6">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {simulated && <Pill tone="bad">Simulated, not your bill</Pill>}{fixed ? <Pill tone="ok">{stage === 2 ? "Fixed: money back" : "Fixed"}</Pill> : !f.informational && <ClassBadge value={f.classification} size="sm" />}{!f.informational && <CatchTag f={f} />}{!f.informational && <CuePills trap={trapOf(f)} refs={refsOf(f)} />}
          {f.informational ? <Pill tone="info">Notice, not an error</Pill> : decision === "resolved" ? <Pill tone="ok">Resolved with vendor</Pill> : decision === "confirmed" ? <Pill tone="bad">Confirmed error</Pill> : decision === "dismissed" ? <Pill>Dismissed</Pill> : decision === "held" ? <Pill tone="warn">On hold</Pill> : suppressed ? <Pill>Same fee dismissed earlier</Pill> : null}
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0"><h3 className="font-heading text-sm font-semibold tracking-tight text-balance sm:text-base">{f.title}</h3>{!f.informational && !barred(f) && <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground">Difference: <span className="num font-semibold text-foreground">{f.difference}</span></p>}</div>
          {D(f.amountAtRisk).gt(0) ? <div className="shrink-0 text-right"><p className={cn("num font-heading text-base font-semibold tracking-tight sm:text-lg", fixed ? "text-ok" : f.classification === "LIKELY_ERROR" ? "text-bad" : "text-warn")}>{formatMoney(f.amountAtRisk, inv.currency)}</p><p className="text-xs text-muted-foreground">{fixed ? (stage === 2 ? "recovered" : "put right") : "at stake"}</p></div> : f.informational ? null : <span className="num shrink-0 text-sm text-muted-foreground">No amount at stake</span>}
        </div>
        <p className="mt-2 text-sm text-muted-foreground" data-testid="finding-plain">{why.plain}</p>
        {yearly && D(f.amountAtRisk).gt(0) && <p className="num mt-1 text-xs text-muted-foreground" data-testid="annual-impact">{formatMoney(yearly, inv.currency)} a year if it repeats</p>}
                {!f.informational && <ComparisonBar f={f} tone={fixed ? "ok" : f.classification === "LIKELY_ERROR" ? "bad" : "warn"} />}
        {!simulated && !f.informational && D(f.amountAtRisk).gt(0) && <LifecyclePills f={f} inv={inv} record={record} decision={decision} className="mt-3" />}
        {!simulated && !f.informational && decision === "open" && !dismissed && <Button size="sm" variant="secondary" className="mt-3 mr-2 min-h-11" onClick={() => { haptic([14, 40, 14]); actions.decideWithUndo(f.id, "confirmed"); }}><Check className="size-4" aria-hidden />Yes, this is wrong</Button>}
        {!simulated && !f.informational && !only && decision === "open" && !dismissed && D(f.amountAtRisk).gt(0) && <Button size="sm" variant="secondary" className="mt-3 mr-2 min-h-11" data-testid="push-back" onClick={onNote}><MailPlus className="size-4" aria-hidden />Dispute this charge</Button>}
        {!simulated && decision === "confirmed" && (stage === 0) && <ReadyMessage f={f} inv={inv} />}
        <button type="button" aria-expanded={expanded} aria-controls={panel} onClick={() => setExpanded(!expanded)} className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-border/50 bg-muted/50 px-3 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
          <Microscope className="size-4 text-primary" aria-hidden />{expanded ? "Hide the evidence" : "Show the evidence"}<ChevronDown className={cn("size-4 transition-transform duration-200", expanded && "rotate-180")} aria-hidden />
        </button>
      </div>
      <AnimatePresence initial={false}>{expanded && (
        <Reveal><div id={panel} className="space-y-3 border-t border-border/50 bg-background/40 px-4 py-4 text-sm sm:space-y-4 sm:px-6 sm:py-5">
          <div className="flex flex-wrap items-center gap-1.5"><SeverityPill value={f.severity} /><ForensicPill f={f} />{(() => { const bs = findingBasis(f); return <span title={bs.detail}><Pill tone={bs.kind === "estimate" ? "warn" : "info"}>{bs.label}</Pill></span>; })()}</div>
          <dl className="grid gap-x-4 gap-y-2 rounded-lg border border-border/50 bg-card/70 p-3 text-sm sm:grid-cols-[8.5rem_1fr]" data-testid="finding-why">
            <dt className="eyebrow">The difference</dt><dd className="num font-medium">{why.delta}</dd>
            <dt className="eyebrow">Compared with</dt><dd>{why.baseline}</dd>
            <dt className="eyebrow">Check used</dt><dd>{why.rule}</dd>
            <dt className="eyebrow">How sure</dt><dd><strong className="font-semibold">{why.confidence.level} confidence.</strong> {why.confidence.reason}</dd>
          </dl>
          <MathTrailBar f={f} currency={inv.currency} />
          {!f.informational && <ProofBreakdown f={f} inv={inv} />}
          {!simulated && <details className="rounded-lg border border-border/50 bg-card/70"><summary className="min-h-10 cursor-pointer px-3 py-2.5 font-medium">Audit Proof &amp; Technical Details</summary><div className="px-3 pb-3"><FindingTelemetry f={f} inv={inv} /></div></details>}
          <EvidenceBlock guide={guide} simulated={simulated} />
          <details open className="rounded-lg border border-border/50 bg-card/70 [&_h4]:mt-2">
            <summary className="min-h-10 cursor-pointer list-none px-3 py-2.5 font-medium">Statistics, evidence &amp; citations</summary>
            <div className="space-y-2 px-3 pb-3">
              {guide.readingNotes.length > 0 && <div><h4 className="eyebrow">How reliable the reading is</h4><ul className="mt-1 list-disc space-y-1 pl-5">{guide.readingNotes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>}
              {!simulated && <FindingRecords inv={inv} f={f} />}
              <div><h4 className="eyebrow">Where to check it</h4><CiteChips className="mt-1.5" citations={citationsFor(f, inv, { contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), invoices: state.invoices })} /></div>
              <div><h4 className="eyebrow">Why we flagged this</h4><ul className="mt-1 list-disc space-y-1 pl-5">{filled(f.evidence).map((e, i) => <li key={i}>{e}</li>)}</ul></div>
              <div><h4 className="eyebrow">What we can’t be sure about</h4><p className="mt-1">{f.uncertainty}</p></div>
            </div>
          </details>
          {!simulated && !f.informational && <ProofExport f={f} inv={inv} />}
          {D(f.amountAtRisk).gt(0) && <p className="num text-muted-foreground">Amount at stake (incl. tax): <strong className="text-ink">{formatMoney(f.amountAtRisk, inv.currency)}</strong></p>}
          {simulated ? <p className="border-t border-line pt-4 text-sm text-muted-foreground">Decisions, notes and tracking are switched off for simulated results, because they would describe a bill that does not exist.</p> : (
          <>
          {savedReason && decision !== "open" && <p className="text-sm text-muted-foreground"><span className="font-medium text-ink">Your reason:</span> {savedReason}</p>}
          {asking && (
            <div className="space-y-2 rounded-xl bg-card p-4 ring-1 ring-line">
              <label htmlFor={`why-${panel}`} className="text-sm font-medium">Why is this fine? <span className="font-normal text-muted-foreground">(kept with your decision; optional)</span></label>
              <div className="flex flex-wrap gap-2">{["Agreed with the vendor", "Already sorted out", "I misread the bill", "Normal for this vendor"].map((t) => <button key={t} type="button" onClick={() => setReason(t)} className="min-h-11 cursor-pointer rounded-full bg-muted px-3 text-sm sm:min-h-9">{t}</button>)}</div>
              <input id={`why-${panel}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="h-11 w-full rounded-xl border bg-canvas px-3 text-sm" placeholder="e.g. Price rise is in the renewal notice" />
              <div className="flex gap-2"><Button size="sm" variant="primary" onClick={() => decide("dismissed", reason)}>Yes, this is fine</Button><Button size="sm" onClick={() => setAsking(false)}>Cancel</Button></div>
            </div>
          )}
          <RememberSuggestion finding={f} vendorId={inv.vendorId} vendorName={inv.vendorName} />
          <LikelyReal finding={f} />
          <OutcomeHint ruleId={f.ruleId} currency={inv.currency} />
          <FindingExtras f={f} inv={inv} />
          <div className="grid grid-cols-2 gap-2 border-t border-line pt-3 sm:flex sm:flex-wrap sm:pt-4 [&>*]:max-sm:min-h-11 [&>*]:max-sm:text-xs">
            {decision !== "confirmed" && (f.informational || decision !== "open" || dismissed) && <Button size="sm" className="max-sm:col-span-2" onClick={() => decide("confirmed")}>Yes, this is wrong</Button>}
            {decision !== "resolved" && decision !== "dismissed" && <Button size="sm" onClick={() => decide("resolved")}>Resolved with vendor</Button>}
            {(decision === "resolved" || decision === "held" || suppressed) && <Button size="sm" onClick={() => actions.setDecision(f.id, "open")}>{decision === "held" ? "Take off hold" : "Reopen"}</Button>}
            {decision !== "dismissed" ? <Button size="sm" onClick={() => decide("dismissed")}>This is fine</Button> : <Button size="sm" onClick={() => actions.setDecision(f.id, "open")}>Reopen</Button>}
            {!(decision === "open" && !dismissed && !f.informational && D(f.amountAtRisk).gt(0)) && <Button size="sm" onClick={onNote}><MailPlus className="size-3.5" aria-hidden />Draft note</Button>}
            {record ? <LinkButton href={`/disputes?case=${encodeURIComponent(record.id)}`} size="sm">Open case: {STATUS_LABEL[record.status]}{(() => { const a = nextAction(record, today()); return a && a.overdueDays > 0 ? ", follow-up overdue" : ""; })()}</LinkButton>
              : D(f.amountAtRisk).gt(0) && <Button size="sm" onClick={() => actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: inv.currency, notes: "" })}>Track in Disputes</Button>}
            <details className="col-span-2 w-full sm:basis-full" data-testid="more-choices"><summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium text-primary">More choices</summary><div className="flex flex-wrap gap-2">
            {(f.ruleId === "price_history" || f.ruleId === "unexpected_fee") && !state.settings.exceptions.some((e) => e.vendorId === inv.vendorId && e.ruleId === f.ruleId) && <Button size="sm" onClick={() => { actions.addVendorException(inv.vendorId, f.ruleId as "price_history" | "unexpected_fee", `Expected from invoice ${inv.number}`); }}>Expected: don’t flag this for {inv.vendorName}</Button>}
            {!f.informational && (decision === "open" || decision === "confirmed") && !dismissed && <Button size="sm" onClick={() => decide("held")}>Hold for now</Button>}
            {decision !== "dismissed" && <Button size="sm" onClick={() => setAsking(true)} aria-expanded={asking}>Fine, add a reason</Button>}
            </div></details>
          </div></>)}
        </div></Reveal>
      )}</AnimatePresence>
    </Card>
  );
}


/** Step two of confirming: the message is already written, with what it is based on, one tap from the clipboard. */
function ReadyMessage({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  const { state } = useAudited();
  const [status, setStatus] = useState("");
  const text = disputeMessageText(inv, f, senderName(state.user));
  const sent = () => {
    const rec = actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: inv.currency, notes: "" });
    setStatus(actions.recordRecoveryEvent(rec.id, { kind: "contacted", date: today(), text: "Dispute message sent (drafted in Overbill)" }) ?? "");
  };
  return (
    <MotionBlock i={0}>
      <div className="mt-3 rounded-lg border border-border/50 bg-muted/40 p-3" data-testid="ready-message">
        <label htmlFor={`msg-${f.id}`} className="text-sm font-semibold">Your dispute message is ready</label>
        <textarea id={`msg-${f.id}`} readOnly rows={6} value={text} className="mt-2 w-full resize-y rounded-xl border bg-card p-2.5 text-xs leading-relaxed" />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="primary" className="min-h-11" onClick={async () => { try { await copySensitive(text); track("copied_note"); triggerHaptic("success"); setStatus("Copied. Nothing was sent."); } catch { setStatus("Could not copy. Select the text and copy it yourself."); } }}><MailPlus className="size-4" aria-hidden />Copy dispute message</Button>
          {D(f.amountAtRisk).gt(0) && <Button size="sm" className="min-h-11" onClick={sent}>I sent it</Button>}
        </div>
        <p role="status" className="mt-1.5 min-h-4 text-xs text-muted-foreground">{status}</p>
      </div>
    </MotionBlock>
  );
}

/** Where the invoice's figures came from, shown above the verdict. Simulated extraction gets an unmissable alert. */
function SourceNotice({ inv }: { inv: Invoice }) {
  const info = extractionInfo(inv);
  const unc = uncertainFieldLabels(inv);
  if (info.kind === "simulated") {
    return (
      <div role="alert" className="mb-4 flex items-start gap-2.5 rounded-lg border border-bad-line bg-bad-bg px-3 py-3 text-xs text-bad sm:px-4 sm:text-sm">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 space-y-1.5">
          <p><strong>Simulated extraction: this is not your document.</strong></p>
          <p>{info.detail}</p>
          <p>Do not use this result to pay or dispute a real invoice. For a real check, upload a CSV, paste the invoice text, or use a PDF whose text you can select.</p>
        </div>
      </div>
    );
  }
  if (info.kind === "sample") return <p className="mb-4 text-xs text-muted-foreground">{info.label}. {info.detail}</p>;
  return (
    <details className="mb-3 text-xs">
      <summary className="min-h-9 cursor-pointer py-2 text-muted-foreground"><span className="font-medium text-foreground">{info.label}</span>, how reliable?</summary>
      <p className="text-muted-foreground">{info.detail}</p>
      {unc.length > 0 && <p className="mt-1 text-muted-foreground">You confirmed the {joinList(unc)} during review because Overbill was unsure.</p>}
    </details>
  );
}

/** What was checked, the exact figures compared with where each came from, and what to verify on the paper bill. */
function EvidenceBlock({ guide, simulated }: { guide: ReturnType<typeof findingGuide>; simulated?: boolean }) {
  const shown = guide.verify.slice(0, 3), more = guide.verify.slice(3);
  return (
    <div className="space-y-3">
      <p><strong className="font-semibold">{guide.ruleName}.</strong> <span className="text-muted-foreground">{guide.checked}</span></p>
      <ul className="divide-y divide-line rounded-md border border-line bg-card" aria-label="Figures compared and where they came from">
        {guide.compared.map((row) => (
          <li key={row.label} className="grid gap-0.5 px-3 py-1.5 sm:grid-cols-[7rem_1fr] sm:gap-3">
            <span className="text-xs font-medium text-muted-foreground sm:text-xs">{row.label}</span>
            <span className="min-w-0"><span className="num block break-words font-semibold">{row.value}</span><span className="block text-xs text-muted-foreground sm:text-xs">{row.from}</span></span>
          </li>
        ))}
      </ul>
      <div>
        <h4 className="eyebrow">{simulated ? "What to do" : "Verify on the original bill"}</h4>
        <ol className="mt-1 list-decimal space-y-1 pl-5">{shown.map((v, i) => <li key={i}>{v}</li>)}</ol>
        {more.length > 0 && <details className="mt-1"><summary className="min-h-9 cursor-pointer text-primary">{more.length} more to check</summary><ol start={4} className="mt-1 list-decimal space-y-1 pl-5">{more.map((v, i) => <li key={i}>{v}</li>)}</ol></details>}
      </div>
    </div>
  );
}

/** Medical bills are marked at the top, but the long checklist stays folded so the page isn't crowded. */
function MedicalNotice() {
  return (
    <details className="mb-3 rounded-xl bg-card ring-1 ring-line">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-semibold">
        <HeartPulse className="size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1">{MEDICAL_TITLE}</span><span className="shrink-0 text-xs font-normal">Checklist</span>
      </summary>
      <div className="px-3 pb-3 text-xs sm:text-sm">
        <p>{MEDICAL_INTRO}</p>
        <ol className="mt-1.5 list-decimal space-y-1 pl-5">{MEDICAL_CHECKLIST.map((c, i) => <li key={i}>{c}</li>)}</ol>
        <p className="mt-2 text-muted-foreground">Overbill compares figures; it can’t tell whether a treatment or code is right. It is never counted as clear to pay automatically.</p>
      </div>
    </details>
  );
}
