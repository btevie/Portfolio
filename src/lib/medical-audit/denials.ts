import { fmt } from "./money";
import type { ClaimReasonCode, Eob, EobLine, MedicalFinding, ProviderBill } from "./types";

/**
 * Denied or unprocessed claims. The insurer's own words are kept exactly as typed (group + reason code, e.g. "CO-45"), and a provider
 * charge tied to a claim the insurer has not paid is flagged before anyone pays it. Integer minor units throughout.
 * A "CO" (contractual obligation) group means the provider, not the patient, carries the amount; any other group is only a prompt to appeal or ask for reprocessing.
 */
const NOT_PAID = new Set(["denied", "unprocessed", "pending"]);
export const STATUS_WORD: Record<NonNullable<EobLine["claimStatus"]>, string> = { paid: "paid", denied: "denied", unprocessed: "not processed yet", pending: "still pending" };

/** "CO-45", "co 45", "PR1" → { group: "CO", code: "45", raw as typed }. Anything that is not group + code is kept as raw text with no group. */
export function parseReasonCodes(text: string): ClaimReasonCode[] {
  return text.split(/[;|\s,]+/).map((t) => t.trim()).filter(Boolean).map((raw) => {
    const m = /^(CO|PR|OA|PI|CR)[-:]?(\d{1,3}|[A-Z]\d{1,3})$/i.exec(raw);
    return m ? { raw, group: m[1].toUpperCase() as ClaimReasonCode["group"], code: m[2].toUpperCase() } : { raw };
  });
}
export const parseClaimStatus = (s?: string): EobLine["claimStatus"] | undefined => {
  const t = (s ?? "").trim().toLowerCase();
  return /^(den|reject)/.test(t) ? "denied" : /^(unproc|not proc|no pay)/.test(t) ? "unprocessed" : /^pend|process(ing)?$/.test(t) ? "pending" : /^paid|^proc/.test(t) ? "paid" : undefined;
};

export function deniedClaimChecks(bill: ProviderBill, eob: Eob): MedicalFinding[] {
  const f = (n: number) => fmt(n, bill.currency), out: MedicalFinding[] = [], used = new Set<string>();
  for (const l of bill.lines) {
    if (l.amountMinor <= 0) continue;
    const e = eob.lines.find((x) => !used.has(x.id) && !!x.code && x.code.toUpperCase() === (l.code ?? "").toUpperCase() && (!x.serviceDate || !l.serviceDate || x.serviceDate === l.serviceDate));
    if (!e) continue;
    used.add(e.id);
    const unpaid = e.claimStatus !== undefined && NOT_PAID.has(e.claimStatus);
    if (!unpaid) continue;
    const codes = (e.reasonCodes ?? []).map((c) => c.raw);
    const providerShare = (e.reasonCodes ?? []).some((c) => c.group === "CO");
    const id = `denied-${l.id}`;
    const proof = [
      `Provider charges ${f(l.amountMinor)} for ${l.code ?? l.description}${l.serviceDate ? ` on ${l.serviceDate}` : ""}`,
      `EOB line "${e.label}": claim ${STATUS_WORD[e.claimStatus!]}${codes.length ? `; codes as printed: ${codes.join(", ")}` : ""}`,
      providerShare ? "A CO (contractual obligation) code puts this amount on the provider, so it should not be billed to you" : "Ask the insurer to reprocess or appeal, and ask the provider to hold the charge until it is settled",
    ];
    out.push(providerShare
      ? { id, kind: "denied_claim_charge", title: `Charged for a line the insurer denied as the provider's responsibility: ${l.code ?? l.description}`, amountMinor: l.amountMinor, lineIds: [l.id], lineAmounts: { [l.id]: l.amountMinor }, proof }
      : { id, kind: "denied_claim_charge", title: `Charge tied to a claim the insurer has not paid: ${l.code ?? l.description}`, amountMinor: 0, lineIds: [l.id], proof });
  }
  return out;
}
