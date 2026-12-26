"use client";
import { useMemo } from "react";
import { ListChecks } from "lucide-react";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { flaggedBills } from "@/lib/insights/flagged-bills";
import { triageQueue } from "@/lib/insights/triage";
import { useSnoozed } from "@/lib/prefs";
import { LinkButton } from "@/components/ui";
import { cn } from "@/lib/cn";

/** The one "check these" button: goes to the one-at-a-time screen. Shows `fallback` when nothing flagged is waiting there. */
export function TriageButton({ className, fallback = null }: { className?: string; fallback?: React.ReactNode }) {
  const { state, audits } = useAudited();
  const snoozed = useSnoozed();
  const waiting = useMemo(() => { const flagged = flaggedBills(state, audits, snoozed); return triageQueue(state, today(), flagged).some((i) => flagged.has(i.id)); }, [state, audits, snoozed]);
  return waiting ? <LinkButton href="/triage" variant="primary" className={cn("detent", className)}><ListChecks className="size-4" aria-hidden />Check problems</LinkButton> : fallback;
}
