/** Real-progress milestones only: they come from the user's own bills and cases, never from the sample data. */
export interface MilestoneStats { checked: number; disputed: number; recovered: number; currency: string; caught?: number; zeroOpen?: boolean; cleanRuns?: number }
export interface Milestone { id: string; message: string }

const MONEY = [50, 100, 250, 500, 1000, 2500, 5000];

export function reached(s: MilestoneStats, fmt: (n: number) => string = (n) => `${n}`): Milestone[] {
  const out: Milestone[] = [];
  if (s.checked >= 1) out.push({ id: "first-check", message: "First bill checked" });
  if (s.checked >= 10) out.push({ id: "checks-10", message: "10 bills checked" });
  if (s.checked >= 50) out.push({ id: "checks-50", message: "50 bills checked" });
  if ((s.caught ?? 0) > 0) out.push({ id: "first-catch", message: "First possible overcharge caught and acted on" });
  if (s.zeroOpen) out.push({ id: "zero-open", message: "Nothing flagged is waiting to be paid" });
  if ((s.cleanRuns ?? 0) >= 5) out.push({ id: "clean-runs-5", message: "5 pay runs with nothing flagged" });
  if (s.disputed >= 1) out.push({ id: "first-dispute", message: "First dispute sent" });
  if (s.recovered > 0) out.push({ id: "first-recovery", message: "First money back" });
  for (const m of MONEY) if (s.recovered >= m) out.push({ id: `recovered-${m}`, message: `${fmt(m)} recovered so far` });
  return out;
}

/** Which milestone ids are about money: only these get the bigger moment. Counts of bills or runs stay quiet. */
export const isMoneyMilestone = (id: string) => id === "first-recovery" || id.startsWith("recovered-");

/** Milestones reached now that were not already seen, oldest first. */
export const fresh = (s: MilestoneStats, seen: string[], fmt?: (n: number) => string) => reached(s, fmt).filter((m) => !seen.includes(m.id));
