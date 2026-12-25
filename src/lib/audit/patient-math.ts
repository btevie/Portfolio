/**
 * Does the insurer arithmetic on a medical bill add up? Charges − adjustments − insurer paid = what you owe, and the like.
 * Exact minor units. A sum that does not add up is a question for the provider or insurer, never a proven overcharge, so no money is claimed.
 */
import { fromMinor, toMinor } from "../engine/minor";
import type { Invoice, MedicalBill, PatientFigures } from "../types";
import { figure } from "../extraction/column-bind";
import { formatMoney } from "./money";

type Key = keyof PatientFigures;
const LABELS: [Key, string][] = [
  ["charges", "total (?:billed )?charges|billed amount|amount billed|total billed"],
  ["adjustments", "(?:insurance |contractual )?adjustments?|contractual write[- ]?off|network discount|write[- ]?off"],
  ["insurerPaid", "insurance paid|insurer paid|plan paid|paid by (?:your )?(?:insurance|insurer|plan)"],
  ["allowed", "allowed amount|amount allowed"],
  ["responsibility", "patient responsibility|your responsibility|patient owes|you (?:may )?owe"],
  ["deductible", "deductible(?: applied)?"],
  ["copay", "co-?pay(?:ment)?"],
  ["coinsurance", "co-?insurance"],
];
const RX = LABELS.map(([k, l]) => [k, new RegExp(`^\\s*(?:${l})\\b[^A-Za-z]*?(?:(?:USD|EUR|GBP)\\s*)?[€$£]?\\s*(\\d[\\d.,]*[.,]\\d{2})\\)?\\s*(?:USD|EUR|GBP|CR)?\\s*$`, "i")] as const);

/** The labelled summary figures a bill prints. A label printed twice with two values is left out: which one is meant is not known. */
export function readPatientFigures(text: string): PatientFigures | null {
  const seen = new Map<Key, Set<string>>();
  for (const line of text.split("\n")) for (const [k, rx] of RX) {
    const v = figure(rx.exec(line)?.[1] ?? "");
    if (v !== null) { seen.set(k, (seen.get(k) ?? new Set()).add(v)); break; }
  }
  const out: PatientFigures = {};
  for (const [k, v] of seen) if (v.size === 1) out[k] = [...v][0];
  return Object.keys(out).length >= 2 ? out : null;
}

export interface PatientMathIssue { code: string; title: string; expectedMinor: bigint; statedMinor: bigint; proof: string[] }

export function checkPatientFigures(figs: PatientFigures, currency: string): PatientMathIssue[] {
  const out: PatientMathIssue[] = [];
  const n = (k: Key) => toMinor(figs[k] ?? "0", currency), has = (...k: Key[]) => k.every((x) => figs[x] !== undefined);
  const s = (v: bigint) => fromMinor(v, currency);
  const expect = (code: string, title: string, expected: bigint, stated: bigint, proof: string) => { if (expected !== stated) out.push({ code, title, expectedMinor: expected, statedMinor: stated, proof: [proof] }); };
  if (has("charges", "adjustments", "insurerPaid", "responsibility"))
    expect("balance", "Charges, adjustments and insurer payment do not leave what you are asked for", n("charges") - n("adjustments") - n("insurerPaid"), n("responsibility"),
      `${s(n("charges"))} − ${s(n("adjustments"))} − ${s(n("insurerPaid"))} = ${s(n("charges") - n("adjustments") - n("insurerPaid"))}; the bill says you owe ${s(n("responsibility"))}`);
  if (has("allowed", "insurerPaid", "responsibility"))
    expect("allowed-split", "Insurer payment plus your share is not the allowed amount", n("allowed"), n("insurerPaid") + n("responsibility"),
      `${s(n("insurerPaid"))} + ${s(n("responsibility"))} = ${s(n("insurerPaid") + n("responsibility"))}; the allowed amount is ${s(n("allowed"))}`);
  if (has("charges", "adjustments", "allowed"))
    expect("adjusted", "Charges less adjustments is not the allowed amount", n("charges") - n("adjustments"), n("allowed"),
      `${s(n("charges"))} − ${s(n("adjustments"))} = ${s(n("charges") - n("adjustments"))}; the allowed amount is ${s(n("allowed"))}`);
  else if (has("charges", "allowed") && n("allowed") > n("charges"))
    out.push({ code: "allowed-over-charges", title: "The allowed amount is more than was charged", expectedMinor: n("charges"), statedMinor: n("allowed"), proof: [`Charged ${s(n("charges"))}, allowed ${s(n("allowed"))}`] });
  if (has("deductible", "copay", "coinsurance", "responsibility"))
    expect("cost-share", "Deductible, copay and coinsurance do not add up to your share", n("deductible") + n("copay") + n("coinsurance"), n("responsibility"),
      `${s(n("deductible"))} + ${s(n("copay"))} + ${s(n("coinsurance"))} = ${s(n("deductible") + n("copay") + n("coinsurance"))}; your share is printed as ${s(n("responsibility"))}`);
  return out;
}

/** The insurer-statement lines the person typed. A sum under the total is normal (not every line typed), so only an excess is raised. */
export function checkTypedEob(m: MedicalBill, currency: string): PatientMathIssue[] {
  const out: PatientMathIssue[] = [];
  const lines = m.eobLines ?? [], n = (v: string) => toMinor(v, currency), s = (v: bigint) => fromMinor(v, currency);
  for (const l of lines) if (l.allowed !== undefined && n(l.patientOwes) > n(l.allowed))
    out.push({ code: `eob-line-${l.id}`, title: `Statement line "${l.label}": your share is more than the allowed amount`, expectedMinor: n(l.allowed), statedMinor: n(l.patientOwes), proof: [`Allowed ${s(n(l.allowed))}, you owe ${s(n(l.patientOwes))}`] });
  if (m.patientResponsibility) {
    const sum = lines.reduce((a, l) => a + n(l.patientOwes), BigInt(0));
    if (sum > n(m.patientResponsibility)) out.push({ code: "eob-sum", title: "Your statement lines add up to more than the statement's total share", expectedMinor: n(m.patientResponsibility), statedMinor: sum, proof: [`Lines add to ${s(sum)}, total share ${s(n(m.patientResponsibility))}`] });
  }
  return out;
}

export function patientMathFindings(inv: Invoice, medical?: MedicalBill): import("../types").AuditFinding[] {
  const issues = [...(inv.patientFigures ? checkPatientFigures(inv.patientFigures, inv.currency) : []), ...(medical ? checkTypedEob(medical, inv.currency) : [])];
  const money = (v: bigint) => formatMoney(fromMinor(v, inv.currency), inv.currency);
  return issues.map((x) => ({
    id: `${inv.id}:arithmetic:patient-math-${x.code}`, invoiceId: inv.id, ruleId: "arithmetic" as const,
    classification: "REVIEW_NEEDED" as const, severity: "medium" as const, title: x.title,
    explanation: `${x.proof[0]}. The insurer figures do not agree with each other, so ask for a corrected statement before paying.`,
    expected: money(x.expectedMinor), actual: money(x.statedMinor), difference: money(x.statedMinor - x.expectedMinor), evidence: x.proof,
    confidence: "medium" as const, confidenceReason: "Exact arithmetic on figures from the bill or your insurer statement.",
    uncertainty: "A payment you already made, or a line that was not captured, can explain the gap.",
    recommendedAction: "Compare with your insurer's explanation of benefits and ask the provider to reconcile the two.",
    amountAtRisk: "0.00",
  }));
}
