import { fmt } from "./money";
import type { MedicalFinding, ProviderBill } from "./types";

export interface EstimateLine { code?: string; description: string; amountMinor: number }
/** An upfront Good Faith Estimate (medical) or vendor quote, in minor units. Give `lines`, `totalMinor`, or both (the stated total wins for the total check). */
export interface Estimate { id: string; label: string; currency: string; totalMinor?: number; lines?: EstimateLine[]; issuedOn?: string }

/** US No Surprises Act: a final bill $400 or more above the Good Faith Estimate can go to patient-provider dispute resolution. Minor units of USD. */
export const GFE_DISPUTE_THRESHOLD_MINOR = 40_000;
/** The dispute threshold for a currency; only USD has one. Other currencies report any overrun and say no formal threshold applies. */
export const gfeThreshold = (currency: string): number => (currency === "USD" ? GFE_DISPUTE_THRESHOLD_MINOR : 0);

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const estimateTotal = (e: Estimate): number => e.totalMinor ?? sum((e.lines ?? []).map((l) => l.amountMinor));

/**
 * Final charges against the estimate. The headline finding is the whole overrun (final − estimate), claimed only when it reaches the threshold;
 * below it the finding is shown at zero so it can still be raised informally. Per-code overruns and codes missing from the estimate are
 * informational (amount 0), so one overrun is never counted twice.
 */
export function auditEstimate(estimate: Estimate, bill: ProviderBill, opts: { thresholdMinor?: number; medical?: boolean } = {}): MedicalFinding[] {
  if (estimate.currency !== bill.currency) return [];
  const f = (n: number) => fmt(n, bill.currency), out: MedicalFinding[] = [];
  const threshold = opts.thresholdMinor ?? (opts.medical === false ? 0 : gfeThreshold(bill.currency));
  const est = estimateTotal(estimate), final = sum(bill.lines.map((l) => l.amountMinor)), over = final - est;
  if (over > 0) {
    const claim = over >= threshold;
    out.push({
      id: `estimate-total-${estimate.id}`, kind: "estimate_exceeded", amountMinor: claim ? over : 0, lineIds: [],
      title: claim ? `Final charges are ${f(over)} above the estimate` : `Final charges are ${f(over)} above the estimate, under the ${f(threshold)} dispute threshold`,
      proof: [`Estimate "${estimate.label}"${estimate.issuedOn ? ` (${estimate.issuedOn})` : ""} = ${f(est)}`, `Final charges (${bill.lines.length} line${bill.lines.length === 1 ? "" : "s"}) = ${f(final)}`, `${f(final)} − ${f(est)} = ${f(over)}`,
        threshold > 0 ? (claim ? `${f(over)} ≥ ${f(threshold)}: the overrun reaches the formal dispute threshold` : `${f(over)} < ${f(threshold)}: below the formal threshold; raise it with the provider first`) : "No formal dispute threshold applies in this currency"],
    });
  }
  const lines = estimate.lines ?? [];
  if (lines.length) {
    const byCode = new Map<string, number>();
    for (const l of lines) if (l.code) byCode.set(l.code.toUpperCase(), (byCode.get(l.code.toUpperCase()) ?? 0) + l.amountMinor);
    const billed = new Map<string, { sum: number; ids: string[] }>();
    for (const l of bill.lines) if (l.code) { const k = l.code.toUpperCase(), g = billed.get(k) ?? { sum: 0, ids: [] }; g.sum += l.amountMinor; g.ids.push(l.id); billed.set(k, g); }
    for (const [code, g] of billed) {
      const quoted = byCode.get(code);
      if (quoted === undefined) out.push({ id: `estimate-unlisted-${estimate.id}-${code}`, kind: "estimate_unlisted", amountMinor: 0, lineIds: g.ids, title: `${code} (${f(g.sum)}) was not on the estimate`, proof: [`Estimate "${estimate.label}" lists no ${code}`, `Billed ${f(g.sum)}`] });
      else if (g.sum > quoted) out.push({ id: `estimate-line-${estimate.id}-${code}`, kind: "estimate_exceeded", amountMinor: 0, lineIds: g.ids, title: `${code} billed ${f(g.sum - quoted)} above its estimate`, proof: [`Estimate ${f(quoted)} for ${code}`, `Billed ${f(g.sum)}`, `${f(g.sum)} − ${f(quoted)} = ${f(g.sum - quoted)}`] });
    }
  }
  return out;
}
