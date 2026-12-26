import { matchItems } from "../engine/assign";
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

const matchCoded = (bill: ProviderBill, eob: Eob) => {
  const lines = bill.lines.filter((l) => l.amountMinor > 0 && l.code), entries = eob.lines.filter((e) => e.code);
  const date = new Map(lines.map((l) => [l.id, l.serviceDate])), eobDate = new Map(entries.map((e) => [e.id, e.serviceDate]));
  return {
    lines, entries,
    ...matchItems(
      lines.map((l) => ({ id: l.id, minor: l.amountMinor, date: l.serviceDate, key: l.code!.toUpperCase() })),
      entries.map((e) => ({ id: e.id, minor: e.billedMinor, date: e.serviceDate, key: e.code!.toUpperCase() })),
      (a, b) => !date.get(a.id) || !eobDate.get(b.id) || date.get(a.id) === eobDate.get(b.id),
    ),
  };
};

/** Bill line id to the EOB lines that stand for it (several when the insurer split it), by procedure code, date and billed amount. */
export function matchBillToEob(bill: ProviderBill, eob: Eob): Map<string, string[]> {
  const m = matchCoded(bill, eob), out = new Map(m.pairs.map((p) => [p.left, [p.right]]));
  for (const s of m.splits) {
    if (s.ambiguous) continue;
    if (s.side === "left") out.set(s.one, s.parts);
    else for (const id of s.parts) out.set(id, [s.one]);
  }
  return out;
}

/** Bill lines the EOB does not account for, or prices differently. Questions to ask, never an amount to dispute. */
export function lineMatchChecks(bill: ProviderBill, eob: Eob): MedicalFinding[] {
  const f = (n: number) => fmt(n, bill.currency), m = matchCoded(bill, eob);
  if (!m.entries.length || !m.lines.length) return [];
  const line = new Map(m.lines.map((l) => [l.id, l])), entry = new Map(m.entries.map((e) => [e.id, e]));
  const name = (id: string) => `${line.get(id)!.code} ${line.get(id)!.description} (${f(line.get(id)!.amountMinor)}${line.get(id)!.serviceDate ? `, ${line.get(id)!.serviceDate}` : ""})`;
  const accounted = matchBillToEob(bill, eob), out: MedicalFinding[] = [];
  const missing = m.lines.filter((l) => !accounted.has(l.id));
  if (missing.length) out.push({
    id: "eob-missing-lines", kind: "eob_mismatch", title: `${missing.length} bill line${missing.length === 1 ? " is" : "s are"} not on the EOB`, amountMinor: 0, lineIds: missing.map((l) => l.id),
    proof: [...missing.map((l) => `No matching EOB line: ${name(l.id)}`), "Ask the provider whether these were sent to your insurer before you pay them."],
  });
  for (const p of m.pairs) {
    if (p.diff === 0) continue;
    out.push({ id: `eob-amount-${p.left}`, kind: "eob_mismatch", title: `The bill and the EOB show different amounts for ${line.get(p.left)!.code}`, amountMinor: 0, lineIds: [p.left],
      proof: [`Bill: ${name(p.left)}`, `EOB "${entry.get(p.right)!.label}" says the provider billed ${f(entry.get(p.right)!.billedMinor)}`, "Ask the provider which figure is right."] });
  }
  return out;
}

export function deniedClaimChecks(bill: ProviderBill, eob: Eob): MedicalFinding[] {
  const f = (n: number) => fmt(n, bill.currency), out: MedicalFinding[] = [], used = new Set<string>();
  // Lines are paired by code, date and billed amount at minimum total cost, so two lines with one code cannot swap statuses by their order.
  const matched = matchBillToEob(bill, eob);
  for (const l of bill.lines) {
    if (l.amountMinor <= 0) continue;
    // Where the insurer split the line, the part it did not pay is the one that matters.
    const mine = eob.lines.filter((x) => !used.has(x.id) && matched.get(l.id)?.includes(x.id));
    const e = mine.find((x) => x.claimStatus !== undefined && NOT_PAID.has(x.claimStatus)) ?? mine[0];
    if (!e) continue;
    // Every part of a split line that was not paid counts, not only the first.
    const refused = mine.filter((x) => x.claimStatus !== undefined && NOT_PAID.has(x.claimStatus));
    for (const x of [e, ...refused]) used.add(x.id);
    const unpaid = e.claimStatus !== undefined && NOT_PAID.has(e.claimStatus);
    if (!unpaid) continue;
    const codes = (e.reasonCodes ?? []).map((c) => c.raw);
    const providerShare = (e.reasonCodes ?? []).some((c) => c.group === "CO");
    const id = `denied-${l.id}`, share = mine.length > 1 ? Math.min(l.amountMinor, refused.reduce((a, x) => a + x.billedMinor, 0)) : l.amountMinor;
    const proof = [
      `Provider charges ${f(l.amountMinor)} for ${l.code ?? l.description}${l.serviceDate ? ` on ${l.serviceDate}` : ""}`,
      `EOB line "${e.label}": claim ${STATUS_WORD[e.claimStatus!]}${codes.length ? `; codes as printed: ${codes.join(", ")}` : ""}`,
      providerShare ? "A CO (contractual obligation) code puts this amount on the provider, so it should not be billed to you" : "Ask the insurer to reprocess or appeal, and ask the provider to hold the charge until it is settled",
    ];
    out.push(providerShare
      ? { id, kind: "denied_claim_charge", title: `Charged for a line the insurer denied as the provider's responsibility: ${l.code ?? l.description}`, amountMinor: share, lineIds: [l.id], lineAmounts: { [l.id]: share }, proof }
      : { id, kind: "denied_claim_charge", title: `Charge tied to a claim the insurer has not paid: ${l.code ?? l.description}`, amountMinor: 0, lineIds: [l.id], proof });
  }
  return out;
}
