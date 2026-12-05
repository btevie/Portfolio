"use client";
import { useMemo } from "react";
import { CountUpMoney } from "@/components/count-up";
import { TriageButton } from "@/components/triage-deck";
import { useAudited } from "@/lib/data/hooks";
import { auditHealth, caughtTotal, equivalent } from "@/lib/engagement";
import { setEquivalents, useCleanRuns, useEquivalents } from "@/lib/prefs";

const R = 26, C = 2 * Math.PI * R;

/** Audit health ring, clean streak and money caught. Updates as findings are triaged. */
export function AuditHealthCard() {
  const { state, audits } = useAudited();
  const cur = state.settings.currency;
  const h = useMemo(() => auditHealth(state, audits), [state, audits]);
  const caught = useMemo(() => caughtTotal(state, audits, cur), [state, audits, cur]);
  const runs = useCleanRuns();
  const on = useEquivalents();
  const like = equivalent(state, caught.toNumber(), cur);
  if (h.score === null) return null;
  return (
    <section aria-label="Audit health" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-card p-3 sm:gap-x-5 sm:gap-y-3 sm:p-4">
      <div className="relative size-12 shrink-0 sm:size-16" role="img" aria-label={`Audit health ${h.score} percent: ${h.clean} of ${h.total} bills with nothing open`}>
        <svg viewBox="0 0 64 64" className="size-full -rotate-90" aria-hidden>
          <circle cx="32" cy="32" r={R} fill="none" strokeWidth="7" className="stroke-muted" />
          <circle cx="32" cy="32" r={R} fill="none" strokeWidth="7" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - h.score / 100)} className="stroke-ok transition-[stroke-dashoffset] duration-500" />
        </svg>
        <span className="num absolute inset-0 grid place-items-center text-sm font-semibold" aria-hidden>{h.score}%</span>
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold">Audit health</h2>
        <p className="num text-xs text-muted-foreground">{h.streak} bill{h.streak === 1 ? "" : "s"} in a row with nothing open · {h.lateSurprises} late surprise{h.lateSurprises === 1 ? "" : "s"}{runs ? ` · ${runs} clean pay run${runs === 1 ? "" : "s"}` : ""}</p>
        <p className="mt-1 text-sm"><span className="num font-heading text-lg font-semibold"><CountUpMoney value={caught.toFixed(2)} currency={cur} /></span> <span className="text-muted-foreground">Overbill caught</span></p>
        {like && <button type="button" aria-pressed={on} onClick={() => setEquivalents(!on)} className="detent mt-1 inline-flex min-h-9 cursor-pointer items-center rounded-full bg-muted px-3 text-xs font-medium pointer-coarse:min-h-11">{on ? like : "What that money buys"}</button>}
      </div>
      <TriageButton className="max-sm:w-full" />
    </section>
  );
}
