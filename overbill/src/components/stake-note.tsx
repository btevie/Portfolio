import { cn } from "@/lib/cn";
import type { Stake } from "@/lib/stakes";

const TONE = { neutral: "border-line bg-muted/50", warn: "border-warn-line bg-warn-bg/40", bad: "border-bad-line bg-bad-bg/40" } as const;

/**
 * A real stake in plain words: the amount in tabular figures, the true date, and the option that is still open.
 * No timer, no pulsing, no guilt. It is a note, not an alarm, so it is not announced as an alert.
 */
export function StakeNote({ stake, className }: { stake: Stake; className?: string }) {
  const [before, after] = stake.text.split(stake.amount);
  return (
    <div className={cn("rounded-lg border px-3 py-2 text-sm", TONE[stake.tone], className)} data-testid="stake-note" data-stake={stake.kind}>
      <p>{before}{after !== undefined && <><strong className="num font-semibold">{stake.amount}</strong>{stake.text.slice(before.length + stake.amount.length)}</>}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{stake.option}</p>
    </div>
  );
}
