/** Escalation dossier for a stalled dispute: what happened, the evidence, the exact variance and a notice. A draft, not legal advice. */
import { formatMoney, str2 } from "./audit/money";
import { caseFigures } from "./recovery";
import type { Audits } from "./data/selectors";
import type { AppState, ISODate, RecoveryRecord } from "./types";

export type Route = "chargeback" | "sepa" | "ombudsman";
export const ROUTE_LABEL: Record<Route, string> = { chargeback: "Card chargeback", sepa: "SEPA direct debit reversal", ombudsman: "Ombudsman or disputes body" };
const TO: Record<Route, string> = { chargeback: "your card issuer", sepa: "your bank", ombudsman: "the relevant disputes body" };
const NOTE: Record<Route, string> = {
  chargeback: "Card schemes set their own time limits and reason codes: ask your issuer.",
  sepa: "An authorised SEPA Core direct debit can usually be refunded within 8 weeks of the debit; an unauthorised one within 13 months.",
  ombudsman: "Most bodies require that you complained to the company first and gave it time to answer.",
};

export function buildDossier(r: RecoveryRecord, s: AppState, audits: Audits, route: Route, today: ISODate): string {
  const inv = s.invoices.find((i) => i.id === r.invoiceId);
  const f = caseFigures(r), m = (v: typeof f.claimed) => formatMoney(str2(v), r.currency);
  const finding = r.findingId && inv ? audits[inv.id]?.findings.find((x) => x.id === r.findingId) : undefined;
  const timeline = [
    ...(inv ? [[inv.date, `Invoice ${inv.number} issued for ${formatMoney(inv.total, inv.currency)}`], [inv.dueDate, "Invoice due"]] : []),
    [r.createdAt.slice(0, 10), "Dispute recorded"],
    ...(r.events ?? []).map((e) => [e.date ?? e.at.slice(0, 10), e.text]),
  ].sort((a, b) => a[0].localeCompare(b[0]));
  return [
    `${ROUTE_LABEL[route].toUpperCase()} DOSSIER (draft)`, `Prepared ${today} for ${TO[route]}. Company: ${r.vendorName}. Subject: ${r.title}.`,
    "", "AMOUNTS", `Disputed: ${m(f.claimed)}`, `Credited or received so far: ${m(f.resolved)}`, `Outstanding: ${m(f.outstanding)}`,
    ...(finding ? [`Expected: ${finding.expected}`, `Billed: ${finding.actual}`, `Difference: ${finding.difference}`] : []),
    "", "CHRONOLOGY", ...timeline.map(([d, t]) => `${d}  ${t}`),
    "", "EVIDENCE", ...(finding ? finding.evidence.map((e) => `>> ${e}`) : ["Attach the bill and your correspondence."]),
    ...(finding ? [`Not certain: ${finding.uncertainty}`] : []),
    "", "FORMAL NOTICE", `I dispute ${m(f.outstanding)} charged by ${r.vendorName}. I have raised this with the company and it remains unresolved. Please review the enclosed chronology and evidence and reverse or refund the amount.`, "", s.user.name || "[Your name]",
    "", `Note: ${NOTE[route]} Overbill sends nothing.`,
  ].join("\n");
}
