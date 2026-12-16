"use client";
import { senderName } from "@/lib/sender";
import Link from "next/link";
import { useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { actions, useAppState } from "@/lib/data/store";
import { analyseOffer, disputeOutcome, nextEscalationDraft, OUTCOME_LABEL, refundClawbacks } from "@/lib/dispute-outcome";
import { disputeBalance, matchCreditMemos } from "@/lib/credit-memo-link";
import { copySensitive } from "@/lib/clipboard";
import type { RecoveryRecord } from "@/lib/types";
import { Button, Pill } from "@/components/ui";

const TONE = { pending: "info", partial: "warn", rejected: "bad", settled: "ok" } as const;

/** Where the vendor stands on one case: outcome, how far a partial offer is from the claim, and the next message to send. */
export function OutcomePanel({ r }: { r: RecoveryRecord }) {
  const app = useAppState();
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const asOf = today();
  const outcome = disputeOutcome(r, asOf);
  const memos = matchCreditMemos(app, asOf).filter((m) => m.recordId === r.id);
  const bal = disputeBalance(r, memos.map((m) => app.invoices.find((i) => i.id === m.memoId)!).filter(Boolean));
  if (!outcome) return null;
  const offer = analyseOffer(r);
  const draft = nextEscalationDraft(r, asOf, senderName(app.user));
  const text = `${draft.subject}\n\n${draft.body}`;
  return (
    <section aria-label="Vendor outcome" className="rounded-xl border border-line bg-card p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2"><strong>Vendor response</strong><Pill tone={TONE[outcome]}>{OUTCOME_LABEL[outcome]}</Pill></p>
      {offer && !offer.full && <p className="num mt-1.5">Offered {formatMoney(offer.offered.toFixed(2), r.currency)} of {formatMoney(offer.claimed.toFixed(2), r.currency)} claimed ({offer.coversPct}%). <strong>{formatMoney(offer.gap.toFixed(2), r.currency)}</strong> still unexplained.</p>}
      {bal.resolution !== "none" && <p className="num mt-1.5">Still disputed: <strong>{formatMoney(bal.remaining, r.currency)}</strong>{bal.resolution === "partial" ? " (partly credited)" : ""}{bal.settledShort ? ". The vendor settled for less than claimed." : ""}</p>}
      {memos.map((m) => {
        const memo = app.invoices.find((i) => i.id === m.memoId);
        return <p key={m.memoId} className="num mt-1.5 flex flex-wrap items-center gap-2" data-testid="memo-match">{m.reason} Record {formatMoney(m.uses, r.currency)}?<Button size="sm" variant="secondary" onClick={() => actions.recordRecoveryEvent(r.id, m.event)}>Record credit{memo?.number ? ` ${memo.number}` : ""}</Button></p>;
      })}
      <div className="mt-2 flex flex-wrap gap-2">
        {outcome !== "settled" && outcome !== "rejected" && r.status !== "recovered" && <Button size="sm" onClick={() => actions.recordRecoveryEvent(r.id, { kind: "reply", date: asOf, text: "The vendor refused the claim.", rejected: true })}>Vendor said no</Button>}
        {draft.stage !== "none" && <Button size="sm" variant="secondary" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? "Hide next message" : "Next message"}</Button>}
      </div>
      {shown && draft.stage !== "none" && (
        <div className="mt-2">
          <pre className="max-h-60 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">{text}</pre>
          <Button size="sm" className="mt-2" onClick={() => { void copySensitive(text).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</Button>
        </div>
      )}
    </section>
  );
}

/** Credits that a later bill took back or never showed. Renders nothing when there is none. */
export function ClawbackWatch() {
  const state = useAppState();
  const flags = refundClawbacks(state);
  if (!flags.length) return null;
  return (
    <section aria-label="Refund clawback watch" className="mb-3 rounded-xl border border-warn-line bg-warn-bg p-3 text-sm">
      <p className="font-semibold text-warn">Refund clawback watch: {flags.length} credit{flags.length === 1 ? "" : "s"} to check</p>
      <ul className="mt-1.5 space-y-1.5">
        {flags.map((f) => { const inv = state.invoices.find((i) => i.id === f.invoiceId); return (
          <li key={`${f.recordId}-${f.invoiceId}-${f.kind}`}>
            <span className="font-medium">{f.vendorName}</span>: {f.kind === "offset" ? "taken back" : "not shown"} <span className="num">{formatMoney(f.amount, inv?.currency ?? "EUR")}</span>. {f.reason}{" "}
            {inv && <Link href={`/invoices/${inv.id}`} className="text-primary hover:underline">Open the bill</Link>}
          </li>); })}
      </ul>
    </section>
  );
}
