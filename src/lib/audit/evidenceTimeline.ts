import { appendEntry, sha256Canonical, verifyEntries, type TamperEntry } from "../tamper-log";

export type MilestoneKind = "dispute_sent" | "cancellation_logged" | "vendor_promise" | "note";
export const MILESTONE_LABEL: Record<MilestoneKind, string> = { dispute_sent: "Dispute sent", cancellation_logged: "Cancellation logged", vendor_promise: "Vendor promise", note: "Note" };

/** What is recorded. Free text stays on this device; the chain stores its SHA-256, so a shared timeline can prove what was written without showing it. */
export interface Milestone {
  kind: MilestoneKind;
  vendorId: string;
  invoiceId?: string;
  summary: string;
  amountCents?: number;
  currency?: string;
  /** Ticket, reference or credit-note number. */
  reference?: string;
  /** For a promise: what was promised, and by when. */
  promisedBy?: string;
}

export type TimelineEntry = TamperEntry;

/** Appends one milestone. The entry holds the content's own hash next to the chain hash, and a rewritten or removed entry breaks every hash after it. */
export async function recordMilestone(log: readonly TimelineEntry[], m: Milestone, at: string): Promise<TimelineEntry[]> {
  const content = { ...m, summary: m.summary.trim().slice(0, 1000) };
  if (!content.summary) throw new Error("Write what happened.");
  return appendEntry(log, { type: "milestone", ...content, contentSha256: await sha256Canonical(content) }, at);
}

export const verifyTimeline = (log: readonly TimelineEntry[]): Promise<number> => verifyEntries(log);

/** The content hash must also match the text: catches an edit that was re-hashed along the whole chain only if the content hash is checked too. */
export async function verifyContent(log: readonly TimelineEntry[]): Promise<number> {
  for (let i = 0; i < log.length; i++) {
    const { type, contentSha256, ...content } = log[i].event as Record<string, unknown>;
    if (type !== "milestone" || contentSha256 !== (await sha256Canonical(content))) return i;
  }
  return -1;
}

export const milestonesFor = (log: readonly TimelineEntry[], f: { vendorId?: string; invoiceId?: string }) =>
  log.filter((e) => (!f.vendorId || e.event.vendorId === f.vendorId) && (!f.invoiceId || e.event.invoiceId === f.invoiceId));

/** Lines for the chargeback or SEPA dossier: when each step happened and its hash, closed by the head of the chain. */
export function dossierLines(entries: readonly TimelineEntry[], log: readonly TimelineEntry[]): string[] {
  if (!entries.length) return [];
  const head = log[log.length - 1].hash;
  return [
    ...entries.map((e) => `${e.at.slice(0, 10)}  ${MILESTONE_LABEL[e.event.kind as MilestoneKind] ?? "Step"}: ${String(e.event.summary).replace(/\s+/g, " ").slice(0, 200)}${e.event.reference ? ` (ref ${String(e.event.reference)})` : ""}  [sha256 ${String(e.event.contentSha256).slice(0, 16)}…]`),
    `Chain head ${head} over ${log.length} recorded steps. I can show each original entry; its SHA-256 must match the one above.`,
  ];
}
