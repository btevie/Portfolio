"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { actions } from "@/lib/data/store";
import { addDays } from "@/lib/cash-shield";
import { hygieneItems, reviewDue, STEPS, type HygieneItem } from "@/lib/hygiene";
import { updateHygiene, useHygiene } from "@/lib/guard-prefs";
import { useVault } from "@/lib/ref-vault";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Button, LinkButton, PageHeader } from "@/components/ui";

export function HygieneLink() {
  const log = useHygiene();
  return <Link href="/hygiene" className="flex min-h-14 items-center justify-between gap-3 rounded-xl bg-card px-4 py-3 text-sm ring-1 ring-border"><span className="font-medium">5-minute autopay and rule review</span><span className="text-xs text-muted-foreground">{reviewDue(log, today()) ? "Due now" : `Done ${fmtDate(log.lastDone!)}`}</span></Link>;
}

export function HygieneReview() {
  const { state, audits } = useAudited();
  const log = useHygiene();
  const [step, setStep] = useState(0);
  const items = useMemo(() => hygieneItems(state, audits, log, today()), [state, audits, log]);
  const here = items.filter((i) => i.step === step);
  const done = step === STEPS.length;
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Autopay and rule review" description="Four steps, about five minutes. Overbill never cancels, pauses or sends anything: these buttons record what you decided." />
      <ol className="mb-4 grid grid-cols-4 gap-1" aria-label="Steps">{STEPS.map((s, n) => <li key={s}><button type="button" aria-current={step === n ? "step" : undefined} onClick={() => setStep(n)} className={cn("min-h-11 w-full cursor-pointer rounded-lg px-1 text-xs font-medium", step === n ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{n + 1}<span className="max-sm:sr-only">. {s}</span> ({items.filter((i) => i.step === n).length})</button></li>)}</ol>
      {done ? (
        <div role="status" className="rounded-xl bg-card p-5 ring-1 ring-border">
          <p className="flex items-center gap-2 font-semibold text-ok"><Check className="size-5" aria-hidden />Review finished</p>
          <p className="mt-1 text-sm text-muted-foreground">{items.length ? `${items.length} item${items.length === 1 ? "" : "s"} left open.` : "Nothing left open."} Next one is due {fmtDate(addDays(today(), 90))}.</p>
          <div className="mt-3"><LinkButton href="/dashboard" variant="primary">Back to Home</LinkButton></div>
        </div>
      ) : (
        <section aria-labelledby="step-h">
          <h2 id="step-h" className="mb-2 text-base font-semibold">{STEPS[step]}</h2>
          {here.length === 0 ? <p className="rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">Nothing to look at here.</p> : <ul className="space-y-2">{here.map((i) => <Row key={i.key} item={i} />)}</ul>}
          <div className="mt-4 flex justify-between gap-2">
            <Button disabled={step === 0} onClick={() => setStep(step - 1)}>Back</Button>
            <Button variant="primary" onClick={() => { if (step === STEPS.length - 1) updateHygiene((l) => ({ ...l, lastDone: today() })); setStep(step + 1); }}>{step === STEPS.length - 1 ? "Finish" : "Next"}</Button>
          </div>
        </section>
      )}
    </div>
  );
}

function Row({ item: i }: { item: HygieneItem }) {
  const ref = useVault().entries?.[i.vendorId ?? ""];
  const [note, setNote] = useState("");
  const verify = () => updateHygiene((l) => ({ ...l, verified: { ...l.verified, [i.key]: today() } }));
  const pause = () => updateHygiene((l) => { const paused = { ...l.paused }; if (i.paused) delete paused[i.pauseKey!]; else paused[i.pauseKey!] = today(); return { ...l, paused }; });
  return (
    <li className="rounded-xl bg-card px-4 py-3 ring-1 ring-border">
      <Link href={i.href} className="block text-sm font-semibold hover:underline">{i.title}</Link>
      <p className="text-xs text-muted-foreground">{i.detail}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" onClick={verify}>{i.step === 3 ? "Keep it" : i.step === 2 ? "Still use it" : "Checked, fine"}</Button>
        {i.disputeHref && <LinkButton href={i.disputeHref}>Dispute</LinkButton>}
        {i.caseId && <Button size="sm" onClick={() => { actions.setRecoveryFollowUp(i.caseId!, addDays(today(), 7), "Ask for written confirmation of the refund"); setNote("Follow-up set for 7 days from now."); }}>Chase in 7 days</Button>}
        {i.pauseKey && <Button size="sm" onClick={pause}>{i.paused ? "Not stopped after all" : "I stopped or paused it"}</Button>}
        {i.pauseKey && ref?.cancelUrl && <a href={ref.cancelUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center text-sm font-medium text-primary underline">Cancellation page</a>}
        {i.exceptionId && <Button size="sm" onClick={() => actions.removeVendorException(i.exceptionId!)}>Switch check back on</Button>}
        {i.rateId && <Button size="sm" onClick={() => actions.removeContractRate(i.rateId!)}>Remove rate</Button>}
      </div>
      {i.pauseKey && i.paused && <p className="mt-1 text-xs text-muted-foreground">Left out of Safe to spend.</p>}
      {note && <p role="status" className="mt-1 text-xs text-ok">{note}</p>}
    </li>
  );
}
