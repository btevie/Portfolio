"use client";
import { ArrowRight } from "lucide-react";
import { OverchargeFlag as ShieldAlert } from "@/components/ui/domain-icons";
import { CiteChips } from "@/components/citations";
import { Card } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { useAnalysis } from "@/lib/data/hooks";
import { cn } from "@/lib/utils";
import { StakeNote } from "@/components/stake-note";
import { useDomainPrefs } from "@/components/bill-forensics";
import { today } from "@/lib/data/selectors";
import { disputeStake } from "@/lib/stakes";
import { D } from "@/lib/audit/money";
import type { Invoice } from "@/lib/types";

/**
 * The one thing to do about this bill. Overlapping rule and statistical findings are folded into a single takeaway;
 * the full figures of every finding stay on its own card below, and in forensic mode they are listed here too.
 */
export function PrimarySignalCard({ inv }: { inv: Invoice }) {
  const { analysis } = useAnalysis();
  const [prefs] = useDomainPrefs();
  const s = analysis.signalFor(inv.id);
  if (!s) return null;
  const stake = disputeStake(inv.date, D(s.amount).times(100).round().toNumber(), inv.currency, prefs.shortWindow, today());
  const hold = s.stance === "hold";
  const more = s.supporting.length;
  return (
    <Card className={cn("mb-4 rounded-xl border p-5 sm:mb-6 sm:p-6", hold ? "border-bad-line bg-bad-bg/40" : "border-warn-line bg-warn-bg/40")} data-testid="primary-signal">
      <p className={cn("hidden items-center gap-2 text-xs font-semibold sm:flex", hold ? "text-bad" : "text-warn")}><ShieldAlert className="size-4" aria-hidden />{hold ? "Hold payment" : "Check before you pay"}</p>
      <div className="mt-1.5 hidden flex-wrap items-start justify-between gap-x-6 gap-y-1 sm:flex">
        <h2 className="font-heading text-base font-semibold text-balance sm:text-lg">{s.headline}</h2>
        {Number(s.amount) > 0 && <p className="num font-heading text-lg font-semibold">{formatMoney(s.amount, inv.currency)}<span className="ml-1.5 text-xs font-normal text-muted-foreground">at stake, counted once</span></p>}
      </div>
      <p className="flex items-start gap-2 text-sm sm:mt-1.5"><ArrowRight className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /><span>{s.action}</span></p>
      {stake && <StakeNote stake={stake} className="mt-3" />}
      <CiteChips citations={s.citations} className="mt-3" />
      {more > 0 && <p className="mt-3 text-xs text-muted-foreground">{s.corroborating > 0 ? `${s.corroborating} other check${s.corroborating === 1 ? " points" : "s point"} the same way. ` : ""}{more - s.corroborating > 0 ? `${more - s.corroborating} more finding${more - s.corroborating === 1 ? "" : "s"} below.` : ""}</p>}
    </Card>
  );
}
