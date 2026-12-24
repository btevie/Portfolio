/** Proof a person pins to a case, and what earlier cases with the same vendor taught. A proof is a pointer: text is read from the live record. */
import { windowLabel } from "./audit/clauses";
import { D, formatMoney } from "./audit/money";
import { caseFigures, eventDay } from "./recovery";
import type { AppState, ProofRef, RecoveryRecord } from "./types";
import { vendorHref } from "./private-ref";

export interface Proof extends ProofRef { label: string; detail: string; href: string }

/** Everything on record for this vendor that could back the case. */
export function proofCandidates(state: Pick<AppState, "invoices" | "contractRates" | "vendors">, r: RecoveryRecord): Proof[] {
  const href = vendorHref(r.vendorId);
  const bills: Proof[] = state.invoices.filter((i) => i.vendorId === r.vendorId && i.currency === r.currency && i.extraction !== "mock")
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((i) => ({ kind: i.isCredit ? "credit" : "bill", id: i.id, label: `${i.isCredit ? "Credit note" : "Bill"} ${i.number}`, detail: `${i.date}, ${formatMoney(i.total, i.currency)}`, href: `/invoices/${i.id}` }));
  const rates: Proof[] = state.contractRates.filter((c) => c.vendorId === r.vendorId && c.currency === r.currency)
    .map((c) => ({ kind: "rate", id: c.id, label: `${c.promo ? "Promo" : "Agreed"} rate “${c.match}”`, detail: `${c.unitPrice} ${c.currency} per ${c.unit}, ${windowLabel(c)}${c.note ? `, ${c.note}` : ""}`, href }));
  const fees: Proof[] = (state.vendors.find((v) => v.id === r.vendorId)?.contract?.feeRules ?? []).filter((f) => f.currency === r.currency)
    .map((f) => ({ kind: "fee", id: f.id, label: `Fee rule “${f.match}”`, detail: `${f.allowed ? (f.maxAmount ? `allowed up to ${f.maxAmount} ${f.currency}` : "allowed") : "not allowed"}, ${windowLabel(f)}`, href }));
  return [...bills, ...rates, ...fees];
}

/** The attached proofs that still exist, in the order attached. A deleted record simply drops out. */
export function attachedProofs(state: Pick<AppState, "invoices" | "contractRates" | "vendors">, r: RecoveryRecord): Proof[] {
  const all = proofCandidates(state, r);
  return (r.proofs ?? []).flatMap((p) => all.filter((c) => c.kind === p.kind && c.id === p.id));
}

export interface VendorMemory { cases: number; open: number; recovered: string; owed: string; lines: { date: string; caseId: string; text: string }[] }

/** What happened before with this vendor, from the person's own case history only. Null when there is none. */
export function vendorMemory(state: Pick<AppState, "recovery">, vendorId: string, currency: string): VendorMemory | null {
  const cases = state.recovery.filter((r) => r.vendorId === vendorId && r.currency === currency);
  if (!cases.length) return null;
  let recovered = D(0), owed = D(0);
  const lines: VendorMemory["lines"] = [];
  for (const r of cases) {
    const f = caseFigures(r);
    recovered = recovered.plus(f.resolved);
    if (f.promised !== null && r.status !== "dismissed") owed = owed.plus(f.promised.minus(f.resolved).gt(0) ? f.promised.minus(f.resolved) : 0);
    for (const e of r.events ?? []) {
      if (!["vendor_response", "counter_offer", "credit_issued", "applied", "received"].includes(e.kind)) continue;
      lines.push({ date: eventDay(e), caseId: r.id, text: `${e.outcome === "rejected" ? "Refused: " : ""}${e.text}${e.amount ? ` (${formatMoney(e.amount, currency)})` : ""}${e.reference ? `, ref ${e.reference}` : ""}` });
    }
  }
  return { cases: cases.length, open: cases.filter((r) => r.status !== "recovered" && r.status !== "dismissed").length, recovered: recovered.toFixed(2), owed: owed.toFixed(2), lines: lines.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5) };
}
