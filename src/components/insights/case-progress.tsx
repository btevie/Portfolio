import { daysBetween, parseISO } from "@/lib/audit/normalize";
import { today } from "@/lib/data/selectors";
import { cn } from "@/lib/cn";
import { StepProgress } from "@/components/ui/step-progress";
import type { RecoveryRecord, RecoveryStatus } from "@/lib/types";

const STEPS = ["Drafted", "Sent", "Vendor replied", "Credit / refund"];
const AT: Record<RecoveryStatus, number> = { flagged: 0, disputed: 1, vendor_responded: 2, credit_issued: 3, recovered: 3, dismissed: -1 };

export function CaseProgress({ r, replyAfterDays }: { r: RecoveryRecord; replyAfterDays: number }) {
  const at = AT[r.status];
  if (at < 0) return null;
  const idle = Math.max(0, daysBetween(parseISO(r.updatedAt)!, parseISO(today())!));
  const late = r.status !== "recovered" && idle > replyAfterDays;
  return (
    <div className="space-y-2">
      <StepProgress done={at + 1} total={STEPS.length} label="Dispute progress" noun="Step" />
      <ol className="grid grid-cols-4 gap-1 text-xs">{STEPS.map((s, i) => <li key={s} aria-current={i === at ? "step" : undefined}><span className={cn("mb-1 block h-1.5 rounded-full", i <= at ? (r.status === "recovered" ? "bg-ok" : "bg-primary") : "bg-muted")} /><span className={i === at ? "font-semibold" : "text-muted-foreground"}>{s}</span></li>)}</ol>
      {r.status !== "recovered" && <p className={cn("num mt-1 text-xs", late ? "text-warn" : "text-muted-foreground")}>{idle} day{idle === 1 ? "" : "s"} since last update{late && `, past your ${replyAfterDays}-day follow-up window`}</p>}
    </div>
  );
}
