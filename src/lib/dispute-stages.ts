import { fmtDate } from "./format";
import { localISODate } from "./parse-guards";
import { escalationFor } from "./escalation";
import type { ISODate, RecoveryRecord } from "./types";
import type { AuditFinding, Invoice } from "./types";
import { dayOf } from "./calendar-date";

/** The three rungs of the escalation ladder, in the order a dispute climbs them. */
export type DisputeStage = "day0" | "day14" | "day28";
export const STAGES: { id: DisputeStage; day: string; name: string }[] = [
  { id: "day0", day: "Day 0", name: "Polite Audit" },
  { id: "day14", day: "Day 14", name: "Ingebrekestelling" },
  { id: "day28", day: "Day 28", name: "Regulator Pack" },
];

/** Placeholder shown where the user must type the date they sent the first message. */
export const FIRST_MESSAGE_DATE = "[date of first message]";

const addDays = (d: ISODate, n: number): ISODate => {
  const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

/**
 * The letter for a later rung (Day 14 formal notice, Day 28 regulator complaint), built by the same escalation rules the
 * Recovery tab uses. When the dispute has not been logged yet, the first-contact date is a [blank] to fill in, never a made-up date.
 */
export function stageLetter(stage: Exclude<DisputeStage, "day0">, inv: Invoice, finding: AuditFinding, sender: string, existing?: RecoveryRecord, asOf: ISODate = localISODate()): { subject: string; body: string; regulator?: { name: string; url: string; note: string } } | null {
  const logged = (existing?.events ?? []).filter((e) => e.kind === "disputed").map((e) => e.date ?? dayOf(e.at)).sort()[0];
  const sent: ISODate = logged ?? asOf;
  const record: RecoveryRecord = existing && logged ? existing : {
    id: "preview", vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: finding.id, title: finding.title,
    amount: finding.amountAtRisk, appliedAmount: existing?.appliedAmount, recoveredAmount: existing?.recoveredAmount, currency: inv.currency, status: "disputed", notes: "", createdAt: asOf, updatedAt: asOf,
    events: [{ id: "preview-sent", at: `${sent}T00:00:00.000Z`, kind: "disputed", text: "", date: sent }],
  };
  const e = escalationFor({ ...record, status: record.status === "recovered" || record.status === "dismissed" ? "disputed" : record.status, events: (record.events ?? []).filter((ev) => ev.kind !== "vendor_response") }, addDays(sent, stage === "day14" ? 14 : 28), sender);
  if (!e?.letter) return null;
  const fix = (t: string) => (logged ? t : t.split(sent).join(FIRST_MESSAGE_DATE).split(fmtDate(sent)).join(FIRST_MESSAGE_DATE));
  return { subject: fix(e.letter.subject), body: fix(e.letter.body), regulator: stage === "day28" ? e.body : undefined };
}

/** Replace [blank] tokens with what the user typed. Empty values leave the blank in place. */
export function applyFills(text: string, fills: Record<string, string>): string {
  let out = text;
  for (const [blank, value] of Object.entries(fills)) if (value.trim()) out = out.split(blank).join(value.trim());
  return out;
}
