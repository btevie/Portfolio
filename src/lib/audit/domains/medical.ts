import { D } from "../money";
import { PANELS } from "../../medical-tracking";
import { finding, fromCents, toCents, type DomainFinding } from "./types";

/** One line of the provider's bill. `patientAmount` is what the line asks the patient to pay. */
export interface MedBillLine { id: string; code?: string; label: string; date?: string; patientAmount: string }
/** One line of the insurer's Explanation of Benefits. */
export interface EobLine { code?: string; date?: string; allowed?: string; patientOwes: string }
export interface Eob { lines: EobLine[]; /** Total the insurer says the patient owes, when the statement shows one. */ patientResponsibility?: string }

export interface MedicalInput { lines: MedBillLine[]; /** The patient balance the provider's statement asks for. */ billedPatientBalance: string; eob?: Eob; inNetwork?: boolean }

/** Component tests already included in a comprehensive code. Only widely known definitions. */
const BUNDLES: Record<string, { name: string; includes: string[] }> = { ...PANELS, "85025": { name: "complete blood count with differential", includes: ["85027", "85004", "85007", "85009"] } };
const MODIFIER = /(?:^|[\s-])(?:59|76|77|XE|XS|XU|XP|91)\b|modifier|repeat|second|additional unit/i;

/** Patient balance on the bill against the patient responsibility on the EOB. */
export function checkEobBalance(i: MedicalInput): DomainFinding[] {
  if (!i.eob || i.eob.patientResponsibility === undefined) return [];
  const diff = D(i.billedPatientBalance).minus(D(i.eob.patientResponsibility));
  if (diff.lt("0.01")) return [];
  return [finding({ id: "med-eob-balance", domain: "medical", code: "eob-balance", severity: "high", title: "Billed more than your insurer says you owe", detail: `The provider asks ${fromCents(toCents(D(i.billedPatientBalance)))}; the EOB says your responsibility is ${fromCents(toCents(D(i.eob.patientResponsibility)))}. Do not pay the difference until the provider explains it. An EOB is not a bill, but it is the insurer's statement of what you owe.`, expected: fromCents(toCents(D(i.eob.patientResponsibility))), actual: fromCents(toCents(D(i.billedPatientBalance))), atRiskCents: toCents(diff) })];
}

/** Lines that ask the patient for more than the matching EOB line says they owe: balance billing when the provider is in network. */
export function checkBalanceBilling(i: MedicalInput): DomainFinding[] {
  if (!i.eob) return [];
  const used = new Set<number>(), out: DomainFinding[] = [];
  for (const l of i.lines) {
    const at = i.eob.lines.findIndex((e, k) => !used.has(k) && !!l.code && e.code?.toUpperCase() === l.code.toUpperCase() && (!l.date || !e.date || l.date === e.date));
    if (at < 0) continue;
    used.add(at);
    const e = i.eob.lines[at], diff = D(l.patientAmount).minus(D(e.patientOwes));
    if (diff.lt("0.01")) continue;
    const beyondAllowed = e.allowed !== undefined && D(l.patientAmount).gt(D(e.allowed));
    out.push(finding({ id: `med-balance-${l.id}`, domain: "medical", code: "balance-billed", severity: "high", title: `Balance billed: ${l.label}`, detail: `The bill asks ${fromCents(toCents(D(l.patientAmount)))} for this line; the EOB says you owe ${fromCents(toCents(D(e.patientOwes)))} ${e.allowed !== undefined ? ` against an allowed amount of ${fromCents(toCents(D(e.allowed)))}` : ""}.${beyondAllowed ? " That is more than the insurer allows for the service at all." : ""}${i.inNetwork === false ? " Out-of-network rules differ: check your plan and any surprise-billing protection before disputing." : " In-network providers generally may not bill above the allowed amount."}`, expected: fromCents(toCents(D(e.patientOwes))), actual: fromCents(toCents(D(l.patientAmount))), atRiskCents: toCents(diff) }));
  }
  return out;
}

/** The same procedure code twice on the same date of service, unless a modifier or unit wording explains it. */
export function checkDuplicateCodes(lines: MedBillLine[]): DomainFinding[] {
  const groups = new Map<string, MedBillLine[]>();
  for (const l of lines) if (l.code && l.date) { const k = `${l.code.toUpperCase()}|${l.date}`; groups.set(k, [...(groups.get(k) ?? []), l]); }
  const out: DomainFinding[] = [];
  for (const [k, g] of groups) {
    if (g.length < 2) continue;
    const dupes = g.slice(1).filter((l) => !MODIFIER.test(l.label));
    if (!dupes.length) continue;
    const [code, date] = k.split("|");
    out.push(finding({ id: `med-dup-${code}-${date}`, domain: "medical", code: "duplicate-code", severity: "medium", title: `Code ${code} billed ${g.length} times on ${date}`, detail: `Only one is normally payable unless a modifier or a second unit applies. ${dupes.length} extra line${dupes.length === 1 ? "" : "s"} carr${dupes.length === 1 ? "ies" : "y"} no modifier wording. Ask for the itemised bill with modifiers.`, expected: "1 line", actual: `${g.length} lines`, atRiskCents: dupes.reduce((a, l) => a + toCents(D(l.patientAmount)), 0), recurrenceKey: `code-${code}` }));
  }
  return out;
}

/** A component test billed on the same date as the comprehensive code that already includes it. */
export function checkUnbundled(lines: MedBillLine[]): DomainFinding[] {
  const out: DomainFinding[] = [];
  for (const parent of lines) {
    const info = parent.code ? BUNDLES[parent.code.toUpperCase()] : undefined;
    if (!info) continue;
    for (const l of lines) {
      if (l.id === parent.id || !l.code || (parent.date ?? "") !== (l.date ?? "") || !info.includes.includes(l.code.toUpperCase())) continue;
      out.push(finding({ id: `med-unbundle-${parent.id}-${l.id}`, domain: "medical", code: "unbundled", severity: "medium", title: `Unbundled: ${l.code} is part of ${parent.code}`, detail: `${parent.code} (${info.name}) already includes ${l.code}. Billing both can charge for the same test twice. Ask whether it was a separate test.`, expected: "included in the panel", actual: fromCents(toCents(D(l.patientAmount))), atRiskCents: toCents(D(l.patientAmount)), recurrenceKey: `code-${l.code}` }));
    }
  }
  return out;
}

export const auditMedicalEob = (i: MedicalInput): DomainFinding[] => [...checkEobBalance(i), ...checkBalanceBilling(i), ...checkDuplicateCodes(i.lines), ...checkUnbundled(i.lines)];
