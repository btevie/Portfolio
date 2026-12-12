import { loopStage } from "./loop";
import type { FindingDecision, RecoveryRecord } from "./types";

export const LIFECYCLE = ["Flagged", "Disputed", "Credited / Saved"] as const;
export type StepState = "done" | "current" | "next" | "later";

/** The state of each of the three pills, or null when the finding was closed with no money to chase. */
export function lifecycleSteps(record: RecoveryRecord | undefined, decision: FindingDecision): StepState[] | null {
  const at = loopStage(record, decision);
  if (at === null) return null;
  if (at === 2) return ["done", "done", "current"];
  return LIFECYCLE.map((_, i) => (i < at ? "done" : i === at ? "current" : i === at + 1 ? "next" : "later"));
}
