import { isSimulated } from "@/lib/evidence";
import type { AppState } from "@/lib/types";

export interface StartStep { label: string; done: boolean; href: string }

/** True when the person has written their dispute message in Overbill: sent, shared, copied or opened in mail. Read from the case history, never from wording a screen could change. */
const draftedDispute = (state: AppState) =>
  state.recovery.some((r) => r.source !== "demo" && (r.events ?? []).some((e) => e.kind === "disputed" && /drafted in overbill/i.test(e.text)));

/**
 * The first-steps checklist, worked out from what is saved, so each step ticks the moment the real thing happens.
 * Sample (demo) data never counts as the person's own work.
 */
export function startSteps(state: AppState): StartStep[] {
  const mine = state.invoices.filter((i) => !i.isCredit && i.source !== "demo" && !isSimulated(i));
  const reviewed = Object.entries(state.decisions).some(([, d]) => d !== "open") || state.recovery.some((r) => r.source !== "demo" && !!r.findingId);
  return [
    // Seeing this list means the private workspace on this device already exists, so that first step is truly done.
    { label: "Set up your private workspace", done: true, href: "/settings" },
    { label: "Check one of your own invoices", done: mine.length > 0, href: "/invoices/new" },
    { label: "Review a finding", done: reviewed, href: "/invoices?status=attention" },
    { label: "Draft a dispute note", done: draftedDispute(state), href: "/invoices?status=attention" },
  ];
}
