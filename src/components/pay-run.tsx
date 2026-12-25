"use client";

import { useBusinessTools } from "@/lib/prefs";
import { CashSplit } from "@/components/ap/cash-split";
import { cashBills } from "@/lib/payments/split-cash";
import { caseFigures } from "@/lib/recovery";
import { PayWarnings } from "@/components/money-trail";
import { PriorityList } from "@/components/priority-list";
import { privacyModeOn, redactForShare } from "@/security/share-redact";
import { PaydayScheduler } from "@/components/econ/scheduler";
import { TimingOptimizer } from "@/components/ap/timing-optimizer";
import { DiscountWatch } from "@/components/ap/discount-watch";
import { isRemittanceHeld, remittanceScan } from "@/lib/ap/remittance-alerts";
import { gatedPaymentExport, type GateItem, GATE_LABEL, MIN_REASON } from "@/lib/ap/export-gates";
import { blocksPayment, scanRails } from "@/lib/forensic/rail-signals";
import { payTiming } from "@/lib/quant/pay-timing";
import { downloadBlob } from "@/lib/download";
import Link from "next/link";
import { CashFlowView } from "@/components/cash-flow";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Check, CheckCircle2, Download, PauseCircle, Wallet } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { balanceDue } from "@/lib/bill-ops";
import { carriedOwed, plusCarried } from "@/lib/carried";
import { dueOn, ledger } from "@/lib/engine/ledger";
import { useAudited } from "@/lib/data/hooks";
import { effectiveClassification, invoiceExposure, isOpen, today } from "@/lib/data/selectors";
import { addCleanRun } from "@/lib/prefs";
import { play } from "@/lib/sound";
import { actions } from "@/lib/data/store";
import { fmtDate } from "@/lib/format";
import { dueDatesCalendar } from "@/lib/calendar";
import { dueWording } from "@/lib/date-reading";
import { safeCsvRow } from "@/lib/csv-safe";
import { timingFlag, timingHeld } from "@/lib/ap/pre-payment";
import { disputedBillIds, holdFor, type ExportRow } from "@/lib/pay-run-guard";
import { planCredits } from "@/lib/credit-plan";
import { passBadges } from "@/lib/pass-badges";
import { recurringSignals } from "@/lib/recurring-watch";
import { emptyMedical, missingShort, needsChecks, withDetected } from "@/lib/medical-tracking";
import { isSimulated } from "@/lib/evidence";
import { cn } from "@/lib/cn";
import type { Currency, Invoice } from "@/lib/types";
import { Button, EmptyState, LinkButton } from "@/components/ui";
import { ContinueFromData } from "@/components/continue-on";
import { vendorHref } from "@/lib/private-ref";


/** Per-currency totals as text. Currencies are never added together. */
function totals(list: Invoice[], amountOf: (i: Invoice) => string = balanceDue): string {
  const m = new Map<Currency, ReturnType<typeof D>>();
  for (const i of list) m.set(i.currency, (m.get(i.currency) ?? D(0)).plus(D(amountOf(i)))); // exact decimal addition, never floating point
  return [...m.entries()].map(([c, n]) => formatMoney(n, c)).join(", ") || "—";
}

const dueText = (due: string) => dueWording(due, today());

function PayTiming({ invoices, amountOf }: { invoices: Invoice[]; amountOf: (i: Invoice) => string }) {
  if (!invoices.length) return null;
  const by = new Map(invoices.map((i) => [i.id, i]));
  return (
    <details className="mb-4 rounded-xl bg-card px-4 py-3 ring-1 ring-border"><summary className="cursor-pointer text-sm font-semibold">Suggested pay dates</summary>
      <ul className="mt-2 space-y-1 text-sm">{payTiming(invoices, today()).map((t) => { const i = by.get(t.invoiceId)!; return <li key={t.invoiceId}><span className="num font-medium">{t.payOn}</span>: {i.vendorName} {formatMoney(amountOf(i), i.currency)} ({t.reason})</li>; })}</ul>
    </details>
  );
}

/** What a clean bill actually passed. Checks that had too little to compare are counted, never shown as passed. */
function PassedChecks({ inv }: { inv: Invoice }) {
  const { state, audits } = useAudited();
  const a = audits[inv.id];
  if (!a) return null;
  const { passed, limited } = passBadges(inv, a, state);
  if (!passed.length) return null;
  return (
    <ul aria-label="Checks passed" data-testid="pass-badges" className="mt-1 flex flex-wrap gap-1">
      {passed.map((b) => <li key={b.id} title={b.title} className="inline-flex items-center gap-0.5 rounded-full bg-ok-bg px-2 py-0.5 text-[11px] font-medium text-ok ring-1 ring-ok-line"><Check className="size-3" aria-hidden />{b.label}</li>)}
      {limited > 0 && <li className="px-1 text-[11px] text-muted-foreground">{limited} check{limited === 1 ? "" : "s"} had little to compare</li>}
    </ul>
  );
}

/** The weekly ritual: before paying a batch, see what is clear to pay and what to hold. */
export function PayRun() {
  const business = useBusinessTools();
  const { state, audits } = useAudited();
  const [overrides, setOverrides] = useState<string[]>([]); // held bills the person chose to include in the payment list, one by one
  const [note, setNote] = useState("");
  const [gates, setGates] = useState<GateItem[]>([]); // items that need a reason before the payment list is made
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<string[]>([]); // bills marked paid on this visit; counted from state, so Undo lowers it
  const positions = useMemo(() => ledger(state), [state]);
  const { ready, hold } = useMemo(() => {
    const unpaid = state.invoices.filter((i) => i.paymentStatus !== "paid" && !i.isCredit && !isSimulated(i)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const drifts = remittanceScan(unpaid, state.vendors, state.ap);
    const rails = scanRails(state.invoices, state.vendors, { baselines: state.ap?.payeeBaselines, forensic: state.forensic, only: (i) => i.paymentStatus !== "paid" });
    const disputed = disputedBillIds(state.recovery);
    const rows = unpaid.map((invoice) => {
      const a = audits[invoice.id];
      const timingF = timingFlag(invoice, state.ap), timing = timingHeld(timingF) ? timingF : null; // arrived at month end or before a holiday: held until confirmed
      const rail = blocksPayment(rails[invoice.id], state.forensic?.reviews?.[invoice.id]) ? rails[invoice.id] : null;
      const drift = isRemittanceHeld(drifts[invoice.id]) ? drifts[invoice.id] : rail ? { headline: `Review needed before paying: ${rail.signals[0].text}.` } : null; // changed bank details: never "clear to pay" until the person has checked them with the vendor
      const open = a ? a.findings.filter((f) => isOpen(state, f, audits)) : [];
      return { invoice, open, drift, timing, disputed: disputed.has(invoice.id), exposure: invoiceExposure(open, invoice.total), wait: invoice.medical ? (needsChecks(withDetected(invoice, state.medicalBills?.[invoice.id] ?? emptyMedical())) ? missingShort(withDetected(invoice, state.medicalBills?.[invoice.id] ?? emptyMedical())) : []) : [], cls: drift || timing || !a || (invoice.medical && needsChecks(withDetected(invoice, state.medicalBills?.[invoice.id] ?? emptyMedical()))) ? "REVIEW_NEEDED" as const : effectiveClassification(state, a, audits) }; // a medical bill stays on hold until the person ticks both checks (or chooses to pay anyway) // no audit yet: hold it, never treat an unchecked invoice as clear
    });
    // A re-sent copy, or a bill fully covered by applied credit, has nothing left to pay, so it is not offered for payment.
    // A bill with an open dispute case is held even when its findings were closed: the vendor still owes an answer.
    return { ready: rows.filter((r) => r.cls === "CLEAR" && !r.disputed && D(dueOn(positions, r.invoice)).gt(0)), hold: rows.filter((r) => r.cls !== "CLEAR" || r.disputed) };
  }, [state, audits, positions]);

  const credits = state.invoices.filter((i) => i.isCredit);
  const carried = useMemo(() => carriedOwed(state.invoices), [state.invoices]);
  const amountOf = (i: Invoice) => plusCarried(dueOn(positions, i), carried, i.id);
  // Unspent credit from the same vendor is taken off automatically, oldest due date first. It is only recorded as applied when the bill is marked paid.
  const plan = useMemo(() => planCredits(state, ready.map((r) => ({ invoice: r.invoice, due: dueOn(positions, r.invoice) }))), [state, ready, positions]);
  const payable = (i: Invoice) => plusCarried(plan.net.get(i.id) ?? dueOn(positions, i), carried, i.id);
  const creditOn = (i: Invoice) => plan.credit.get(i.id) ?? "0.00";
  const settlementsFor = (ids: string[]) => plan.allocations.filter((x) => ids.includes(x.invoiceId)).map((a) => ({ creditId: a.creditId, input: { kind: "applied" as const, amount: a.amount, date: today(), reference: `Pay run ${today()}`, appliedToId: a.invoiceId, note: "Taken off in the pay run.", confirmed: true } }));
  const markPaid = (ids: string[]) => { const e = actions.markPaidWithCredits(ids, settlementsFor(ids)); if (e) { setNote(`Nothing was marked paid: ${e}`); return; } setMarked((m) => [...m, ...ids]); };
  const copies = hold.map((r) => r.invoice).filter((i) => positions.get(i.id)!.countedOn !== i.id);
  const watch = useMemo(() => recurringSignals(state.invoices, today()), [state.invoices]);

  const claimed = (id: string) => state.recovery.filter((r) => r.invoiceId === id).reduce((t, r) => t.plus(caseFigures(r).outstanding), D(0)).toFixed(2);
  const payRow = (i: Invoice, amount: string, exposure: string, blocked: boolean) => ({ id: i.id, label: `${i.vendorName} ${i.number}`.trim(), amount, exposure, claimed: claimed(i.id), blocked, copy: positions.get(i.id)!.countedOn !== i.id, dueDate: i.dueDate, currency: i.currency });
  const splitBills = cashBills([...ready.map((r) => payRow(r.invoice, payable(r.invoice), "0.00", false)), ...hold.map((r) => payRow(r.invoice, amountOf(r.invoice), r.exposure.toFixed(2), !!(r.drift || r.timing || r.disputed || r.wait.length || !audits[r.invoice.id])))], today());

  function exportCalendar() {
    const flagged = new Set(hold.map((r) => r.invoice.id));
    const blob = new Blob([dueDatesCalendar([...ready, ...hold].map((r) => r.invoice), flagged)], { type: "text/calendar" });
    downloadBlob(blob, "overbill-due-dates.ics");
  }

  /** The payment list. Held bills are left out unless you ticked them yourself; those carry the reason they were held. */
  function exportReady() {
    const rows: ExportRow[] = [
      ...ready.map((r) => ({ invoice: r.invoice, amount: payable(r.invoice), credit: creditOn(r.invoice), hold: null })),
      ...hold.map((r) => ({ invoice: r.invoice, amount: amountOf(r.invoice), credit: "0.00", hold: holdFor({ open: r.open, disputed: r.disputed, bankHeadline: r.drift?.headline, timingHeadline: r.timing?.headline, medicalWaiting: r.wait, audited: !!audits[r.invoice.id] }) ?? { kinds: ["flagged" as const], reasons: ["Held"] } })),
    ].filter((r) => D(r.amount).gt(0));
    const g = gatedPaymentExport(rows, new Set(overrides), state.invoices, state.ap);
    if (!g.ok) { setGates(g.pending); setNote(`${g.pending.length} item${g.pending.length === 1 ? " needs" : "s need"} a reason before the payment list is made.`); return; }
    setGates([]);
    const out = g;
    actions.logHeldIncluded(rows.filter((r) => r.hold && overrides.includes(r.invoice.id)).map((r) => ({ invoiceId: r.invoice.id, reasons: r.hold!.reasons })));
    setNote(out.blocked.length ? `${out.blocked.length} held bill${out.blocked.length === 1 ? " was" : "s were"} left out of the list.${out.overridden ? ` ${out.overridden} included because you ticked ${out.overridden === 1 ? "it" : "them"}.` : ""}` : out.overridden ? `${out.overridden} held bill${out.overridden === 1 ? "" : "s"} included because you ticked ${out.overridden === 1 ? "it" : "them"}.` : "");
    downloadBlob(out.csv, `overbill-pay-run-${today()}.csv`);
    if (g.gates.length) downloadBlob(g.gateLog, `overbill-pay-run-approvals-${today()}.csv`);
  }

  /** What to hold, and why, for whoever pays the bills. Amounts are possible, not confirmed. */
  function exportHold() {
    const head = ["vendor", "invoice_number", "due_date", "currency", "amount_due", "possible_overcharge_not_confirmed", "why_held"];
    const lines = hold.map(({ invoice: i, open, exposure, wait, drift, timing, disputed }) => safeCsvRow([i.vendorName, i.number, i.dueDate, i.currency, amountOf(i), exposure.toFixed(2), [...(disputed ? ["Open dispute case"] : []), ...(drift ? [drift.headline] : []), ...(timing ? [timing.headline] : []), ...(wait.length ? [`Medical bill, not ticked yet: ${wait.join("; ")}`] : []), ...open.map((f) => f.title)].join(" | ") || "Audit not available yet"]));
    { const csv = [safeCsvRow(head), ...lines].join("\n"); downloadBlob(privacyModeOn() ? redactForShare(csv, state) : csv, `overbill-hold-list-${today()}.csv`); }
  }

  const done = state.invoices.filter((i) => i.paymentStatus === "paid" && marked.includes(i.id)).length;
  const doneText = `You marked ${done} bill${done === 1 ? "" : "s"} paid. Overbill does not check this against your bank.`;

  const readySection = (
    <section aria-labelledby="ready-h" className={cn(ready.length === 0 && "mt-4 rounded-xl bg-muted px-4 py-3")}>
        <div className={cn("flex flex-wrap items-center justify-between gap-2", ready.length > 0 && "mb-2")}>
          <h2 id="ready-h" className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 className="size-4 text-ok" aria-hidden />OK to pay</h2>
          {ready.length === 0 && overrides.length > 0 && <Button onClick={exportReady}><Download className="size-4" aria-hidden />Payment list (CSV)</Button>}
          {ready.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={exportReady}><Download className="size-4" aria-hidden />Payment list (CSV)</Button>
              <Button variant="primary" onClick={() => { markPaid(ready.map((r) => r.invoice.id)); if (ready.some((r) => r.invoice.source !== "demo")) addCleanRun(today()); play("stamp"); }}>Mark all paid</Button>
            </div>
          )}
        </div>
        {ready.length === 0 ? <div className="mt-1"><p className="text-sm text-muted-foreground">{done ? doneText : "Nothing is clear to pay yet."}</p><ContinueFromData ctx={{ skip: ["/pay-run"] }} bare className="mt-2" title="While you wait" /></div> : (
          <ul className="space-y-4">
            {ready.map(({ invoice: i }, k) => {
              const due = dueText(i.dueDate);
              return (
                <motion.li key={i.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(k, 8) * 0.03, duration: 0.25 }} className="flex min-h-16 items-center justify-between gap-3 rounded-xl bg-card px-4 py-3 ring-1 ring-border">
                  <Link href={`/invoices/${i.id}`} className="min-w-0 flex-1"><p className="break-words text-sm font-semibold">{i.vendorName}</p><p className={cn("text-xs", due.late ? "font-medium text-bad" : "text-muted-foreground")}>{i.number}, {due.text}, {fmtDate(i.dueDate)}</p><PassedChecks inv={i} /></Link>
                  <div className="shrink-0 text-right"><p className="num text-sm font-semibold">{formatMoney(payable(i), i.currency)}</p>{D(creditOn(i)).gt(0) && <p className="num text-xs text-ok" data-testid="credit-taken">{formatMoney(creditOn(i), i.currency)} credit taken off</p>}</div>
                  <button type="button" onClick={() => markPaid([i.id])} className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-full bg-muted px-3.5 text-sm font-medium transition-transform active:scale-95">Mark paid</button>
                </motion.li>
              );
            })}
          </ul>
        )}
        <p className={cn("text-xs text-muted-foreground", ready.length > 0 ? "mt-3" : "mt-1")}>“OK to pay” means these checks found no issues. It is not a guarantee. Overbill never makes payments; this list is for you to pay from your own bank.</p>
      </section>
  );

  if (ready.length + hold.length === 0) {
    return (
      <>
        <header className="mb-4"><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Bills to pay</h1></header>
        {credits.length > 0 && <p className="mb-4 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">You have {credits.length} credit note{credits.length === 1 ? "" : "s"} worth {totals(credits)}. They are not subtracted here. <Link href="/invoices?status=credits" className="font-medium text-primary hover:underline">Check whether each was applied or refunded</Link>.</p>}
        <EmptyState icon={done ? CheckCircle2 : Wallet} title={done ? "Pay run done" : "Nothing to pay"} action={<LinkButton href="/invoices/new" variant={done ? "secondary" : "primary"}>Check a bill</LinkButton>}>{done ? doneText : state.invoices.some((i) => !i.isCredit) ? "Nothing is left to pay. New invoices you check will show up here." : "No bills have been added yet. Credit notes are tracked separately and are not payable."}</EmptyState>
      </>
    );
  }

  return (
    <div className="mx-auto max-w-3xl lg:max-w-none">
      <header className="mb-4 sm:mb-6">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Bills to pay</h1>
        <p className="mt-1 text-sm text-muted-foreground">What you can pay now, and what to wait on.</p>
        <div className="mt-1 flex flex-wrap gap-x-5 text-sm">{business && <Link href="/payments" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">Check a bank statement for double payments</Link>}{business && <Link href="/close" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">Month-end close checklist</Link>}
        <button type="button" onClick={exportCalendar} className="inline-flex min-h-11 cursor-pointer items-center font-medium text-primary hover:underline">Add due dates to your calendar (.ics)</button></div>
      </header>
      <PayWarnings />

      <section aria-label="Summary" className={cn("mb-4 grid gap-3", ready.length > 0 && "grid-cols-2")}>
        {ready.length > 0 && <div className="rounded-xl bg-ok-bg px-3.5 py-3.5 text-ok ring-1 ring-ok-line"><p className="text-xs">OK to pay</p><p className="num mt-1 text-lg font-semibold sm:text-2xl">{totals(ready.map((r) => r.invoice), payable)}</p><p className="text-xs opacity-80">{ready.length} invoice{ready.length === 1 ? "" : "s"}</p></div>}
        <div className="rounded-xl bg-warn-bg px-3.5 py-3.5 text-warn ring-1 ring-warn-line"><p className="text-xs">Don’t pay yet</p><p className="num mt-1 text-lg font-semibold sm:text-2xl">{totals(hold.map((r) => r.invoice), amountOf)}</p><p className="text-xs opacity-80">{hold.length} invoice{hold.length === 1 ? "" : "s"}</p></div>
      </section>

      {copies.length > 0 && <p role="note" data-testid="resent-note" className="mb-4 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">{copies.length} re-sent cop{copies.length === 1 ? "y is" : "ies are"} listed but not added to the totals ({totals(copies, (i) => i.total)}). Pay each bill once.</p>}

      {credits.length > 0 && (
        <p className="mb-4 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">You also hold {credits.length} credit note{credits.length === 1 ? "" : "s"} worth {totals(credits)}. Amounts to pay above are less part payments and credit you confirmed as applied. <Link href="/invoices?status=credits" className="font-medium text-primary hover:underline">Check whether each was applied or refunded</Link>.</p>
      )}

      {hold.length > 0 && (
        <section aria-labelledby="hold-h" className="mb-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 id="hold-h" className="flex items-center gap-2 text-sm font-semibold"><PauseCircle className="size-4 text-warn" aria-hidden />Don’t pay yet</h2>
            <button type="button" onClick={exportHold} className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline sm:min-h-9"><Download className="size-3.5" aria-hidden />Hold list (CSV)</button>
          </div>
          <ul className="space-y-4">
            {hold.map(({ invoice: i, open, exposure, wait, drift, timing, disputed }, k) => {
              const due = dueText(i.dueDate);
              return (
                <motion.li key={i.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(k, 8) * 0.03, duration: 0.25 }}>
                  <Link href={`/invoices/${i.id}`} className="flex min-h-16 items-center justify-between gap-3 rounded-xl bg-card px-4 py-3 ring-1 ring-border transition-transform active:scale-[0.98]">
                    <div className="min-w-0"><p className="break-words text-sm font-semibold">{i.vendorName} <span className="num font-normal text-muted-foreground">{i.number}</span></p><p className={cn("break-words text-xs", drift ? "font-medium text-bad" : "text-muted-foreground")}>{drift ? drift.headline : timing && !open.length && !disputed && !wait.length ? timing.headline : disputed && !open.length ? "Open dispute case: wait for the vendor" : wait.length ? `Medical bill, waiting on you: ${wait.join(" and ")}` : open[0]?.title ?? (i.medical ? "Medical bill: checked by you, with open findings" : i.number)}</p><p className={cn("text-xs font-medium", due.late ? "text-bad" : "text-muted-foreground")}>{due.text}</p></div>
                    <div className="shrink-0 text-right"><p className="num text-sm font-semibold">{formatMoney(amountOf(i), i.currency)}</p>{positions.get(i.id)!.countedOn !== i.id && <p className="text-xs text-muted-foreground">copy, not counted</p>}{i.paidAmount && <p className="num text-xs text-muted-foreground">{formatMoney(i.paidAmount, i.currency)} already paid</p>}{exposure.gt(0) && <p className="num text-xs font-medium text-warn">{formatMoney(exposure, i.currency)} possible overcharge</p>}</div>
                  </Link>
                  {timing && <button type="button" className="mt-1 min-h-9 px-1 text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => actions.confirmTiming(i.id)}>I expected this bill: release the timing hold</button>}
                  <label className="mt-1 flex min-h-9 cursor-pointer items-center gap-2 px-1 text-xs text-muted-foreground"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={overrides.includes(i.id)} onChange={(e) => setOverrides(e.target.checked ? [...overrides, i.id] : overrides.filter((x) => x !== i.id))} />Include in the payment list anyway</label>
                </motion.li>
              );
            })}
          </ul>
        </section>
      )}

      {readySection}
      {gates.length > 0 && (
        <ul aria-label="Confirm before export" className="mt-3 space-y-4">
          {gates.map((g) => (
            <li key={g.ref} className="rounded-xl bg-muted px-4 py-3 text-sm">
              <p className="font-medium">{g.vendorName} <span className="num font-normal text-muted-foreground">{g.invoiceNumber}</span>: {g.kinds.map((k) => GATE_LABEL[k]).join(", ")}</p>
              <label className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Why is this fine?
                <input className="min-h-9 min-w-0 flex-1 rounded-lg border bg-background px-2 text-sm text-foreground" value={reasons[g.ref] ?? ""} onChange={(e) => setReasons({ ...reasons, [g.ref]: e.target.value })} placeholder={`At least ${MIN_REASON} characters`} />
              </label>
              <button type="button" className="mt-1 min-h-9 px-1 text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => { const e = actions.confirmGate(g, reasons[g.ref] ?? ""); if (e) setNote(e); else { setGates(gates.filter((x) => x.ref !== g.ref)); setNote("Confirmed. Make the payment list again."); } }}>Confirm and record my reason</button>
            </li>
          ))}
        </ul>
      )}
      {note && <p role="status" data-testid="export-note" className="mt-2 text-xs text-muted-foreground">{note}</p>}

      <DiscountWatch invoices={[...ready, ...hold].map((r) => r.invoice)} className="mt-4" />
      <div className="mt-4"><TimingOptimizer invoices={[...ready, ...hold].map((r) => r.invoice)} /></div>
      <details className="rounded-xl bg-card px-4 ring-1 ring-line" data-testid="pay-planning">
        <summary className="min-h-12 cursor-pointer content-center text-sm font-semibold">Cash flow and pay order</summary>
        <div className="pb-3">
          <PaydayScheduler invoices={ready.map((r) => r.invoice)} />
          <PayTiming invoices={ready.map((r) => r.invoice)} amountOf={amountOf} />
          <CashSplit bills={splitBills} today={today()} />
          <CashFlowView />
          <PriorityList />
        </div>
      </details>

      {watch.length > 0 && (
        <details className="mt-4 rounded-xl bg-card px-4 ring-1 ring-line" data-testid="recurring-watch">
          <summary className="min-h-12 cursor-pointer content-center text-sm font-semibold">Recurring bills to double-check ({watch.length})</summary>
          <p className="mb-2 text-xs text-muted-foreground">Worked out from each vendor’s own bill dates and totals. These are prompts to look, not proof of a problem.</p>
          <ul className="space-y-4 pb-3">
            {watch.map((s) => (
              <li key={`${s.vendorId}-${s.currency}-${s.kind}`} className="rounded-lg bg-muted/60 px-4 py-3">
                <Link href={vendorHref(s.vendorId)} className="block">
                  <p className="text-sm font-semibold">{s.vendorName} <span className="font-normal text-muted-foreground">: {s.headline}</span></p>
                  <p className="mt-1 text-xs text-muted-foreground">{s.detail}</p>
                  <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-3">{s.figures.map((f) => <div key={f.label}><dt className="text-muted-foreground">{f.label}</dt><dd className="num font-medium">{f.value}</dd></div>)}</dl>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
