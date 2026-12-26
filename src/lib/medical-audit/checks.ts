import { PANELS } from "../medical-tracking";
import { fmt, mulDiv } from "./money";
import { adjustmentChecks } from "./adjustments";
import { codingChecks } from "./coding";
import { deniedClaimChecks, lineMatchChecks } from "./denials";
import { auditEstimate, type Estimate } from "./estimate";
import type { Eob, MedicalFinding, ProviderBill, ProviderLine } from "./types";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const key = (code?: string, date?: string) => `${(code ?? "").toUpperCase()}|${date ?? ""}`;
const one = (l: ProviderLine, amount = l.amountMinor): Pick<MedicalFinding, "lineIds" | "lineAmounts" | "amountMinor"> => ({ lineIds: [l.id], lineAmounts: { [l.id]: amount }, amountMinor: amount });

// ───────── Provider bill vs EOB ─────────

/**
 * Balance billing, uncredited insurer payments and mismatched patient-responsibility totals.
 * Everything is integer minor units; each finding carries the sums so it can be redone by hand.
 */
export function reconcileEob(bill: ProviderBill, eob: Eob): MedicalFinding[] {
  const cur = bill.currency, f = (n: number) => fmt(n, cur), out: MedicalFinding[] = [];
  const eobLines = eob.lines;

  // The EOB must add up on its own before it is trusted: allowed = insurer paid + patient owes, line by line and against printed totals.
  for (const e of eobLines.filter((x) => x.allowedMinor !== undefined && x.allowedMinor !== x.insurerPaidMinor + x.patientRespMinor))
    out.push({ id: `eob-inconsistent-${e.id}`, kind: "eob_inconsistent", title: `EOB line "${e.label}" does not add up`, amountMinor: 0, lineIds: [], proof: [`Allowed ${f(e.allowedMinor!)} ≠ insurer paid ${f(e.insurerPaidMinor)} + you owe ${f(e.patientRespMinor)} = ${f(e.insurerPaidMinor + e.patientRespMinor)}`] });
  const totalResp = sum(eobLines.map((e) => e.patientRespMinor)), totalPaid = sum(eobLines.map((e) => e.insurerPaidMinor));
  if (eob.totals?.patientRespMinor !== undefined && eob.totals.patientRespMinor !== totalResp)
    out.push({ id: "eob-total-resp", kind: "eob_inconsistent", title: "EOB patient-responsibility total does not match its lines", amountMinor: 0, lineIds: [], proof: [`Lines add to ${f(totalResp)}; printed total ${f(eob.totals.patientRespMinor)}`] });
  if (eob.totals?.insurerPaidMinor !== undefined && eob.totals.insurerPaidMinor !== totalPaid)
    out.push({ id: "eob-total-paid", kind: "eob_inconsistent", title: "EOB insurer-paid total does not match its lines", amountMinor: 0, lineIds: [], proof: [`Lines add to ${f(totalPaid)}; printed total ${f(eob.totals.insurerPaidMinor)}`] });

  // An EOB that does not add up is reported as it is: no amount is claimed from figures that cannot be trusted yet.
  if (out.length) return out;

  // What the insurer's contract writes off (billed − allowed), where the EOB shows an allowed amount.
  const writtenOff = sum(eobLines.map((e) => (e.allowedMinor !== undefined ? Math.max(0, e.billedMinor - e.allowedMinor) : 0)));

  if (bill.patientBalanceMinor !== undefined) {
    const asked = bill.patientBalanceMinor, excess = asked - totalResp;
    if (excess > 0) {
      const balance = writtenOff > 0 && excess <= writtenOff;
      out.push({
        id: balance ? "balance-billing" : "patient-resp-mismatch", kind: balance ? "balance_billing" : "patient_responsibility_mismatch",
        title: balance ? "Billed for amounts the insurer's contract writes off" : "Amount asked of you is more than the EOB says you owe",
        amountMinor: excess, lineIds: [],
        proof: [
          `Statement asks you for ${f(asked)}`,
          `EOB patient responsibility (sum of ${eobLines.length} line${eobLines.length === 1 ? "" : "s"}) = ${f(totalResp)}`,
          `${f(asked)} − ${f(totalResp)} = ${f(excess)} more than the EOB says you owe`,
          ...(writtenOff > 0 ? [`EOB contractual write-off (billed − allowed) = ${f(writtenOff)}${balance ? `; the extra ${f(excess)} fits inside it` : ""}`] : []),
        ],
      });
    }
  }

  if (bill.insuranceCreditedMinor !== undefined && totalPaid > 0) {
    const missing = totalPaid - bill.insuranceCreditedMinor;
    if (missing > 0) out.push({
      id: "uncredited-insurer-payment", kind: "uncredited_insurer_payment", title: "Insurer payment not fully credited on the statement", amountMinor: missing, lineIds: [],
      proof: [`EOB insurer paid = ${f(totalPaid)}`, `Statement credits insurance ${f(bill.insuranceCreditedMinor)}`, `${f(totalPaid)} − ${f(bill.insuranceCreditedMinor)} = ${f(missing)} not credited`],
    });
  }
  return out;
}

// ───────── Duplicates and units ─────────

/** Modifiers that make a repeat of the same code on the same day legitimate (repeat, distinct, separate, side). */
export const REPEAT_MODIFIERS = new Set(["24", "25", "50", "58", "59", "76", "77", "78", "79", "91", "LT", "RT", "XE", "XP", "XS", "XU"]);
const hasRepeatModifier = (l: ProviderLine) => (l.modifiers ?? []).some((m) => REPEAT_MODIFIERS.has(m.toUpperCase()));
const isVisit = (code?: string) => !!code && /^992\d\d$/.test(code);
/** On a non-visit code, this many units is questioned even with no history to compare to. */
export const UNIT_SPIKE_ABS = 25;

export function duplicateAndUnitChecks(bill: ProviderBill, history: { code: string; units: number }[] = []): MedicalFinding[] {
  const f = (n: number) => fmt(n, bill.currency), out: MedicalFinding[] = [];
  const groups = new Map<string, ProviderLine[]>();
  for (const l of bill.lines) if (l.code && l.serviceDate) groups.set(key(l.code, l.serviceDate), [...(groups.get(key(l.code, l.serviceDate)) ?? []), l]);
  for (const [k, ls] of groups) {
    if (ls.length < 2) continue;
    const [first, ...rest] = ls;
    const bad = rest.filter((l) => !hasRepeatModifier(l));
    if (!bad.length) continue;
    const amount = sum(bad.map((l) => l.amountMinor));
    out.push({
      id: `duplicate-${k}`, kind: "duplicate_code", title: `${first.code} billed ${ls.length} times on ${first.serviceDate} with no repeat modifier`, amountMinor: amount,
      lineIds: bad.map((l) => l.id), lineAmounts: Object.fromEntries(bad.map((l) => [l.id, l.amountMinor])),
      proof: [`${ls.length} lines for ${first.code} on ${first.serviceDate}; the first (${f(first.amountMinor)}) is kept`, `Repeats without a modifier such as 76, 77, 91 or 59: ${bad.map((l) => f(l.amountMinor)).join(" + ")} = ${f(amount)}`],
    });
  }
  for (const l of bill.lines) {
    if (l.units < 1 || !l.code) continue;
    const peers = history.filter((h) => h.code === l.code).map((h) => h.units).sort((a, b) => a - b);
    const median = peers.length >= 3 ? peers[Math.floor(peers.length / 2)] : null;
    const expected = isVisit(l.code) ? 1 : median !== null && l.units >= Math.max(5, median * 5) ? Math.max(1, median) : l.units >= UNIT_SPIKE_ABS ? UNIT_SPIKE_ABS - 1 : null;
    if (expected === null || l.units <= expected) continue;
    const kept = mulDiv(l.amountMinor, expected, l.units), excess = l.amountMinor - kept;
    out.push({
      id: `units-${l.id}`, title: `${l.code} billed for ${l.units} units`, kind: "unit_inflation", ...one(l, excess),
      proof: [`Line total ${f(l.amountMinor)} for ${l.units} units`, `Expected up to ${expected} unit${expected === 1 ? "" : "s"}: ${f(l.amountMinor)} × ${expected} ÷ ${l.units} = ${f(kept)}`, `${f(l.amountMinor)} − ${f(kept)} = ${f(excess)} questioned`],
    });
  }
  return out;
}

// ───────── Unbundling, time units, discharge ─────────

const SUPPLY_CODE = /^(A4\d{3}|A6\d{3}|99070)$/i;
const SUPPLY_WORDS = /\b(gauze|gloves?|drapes?|syringes?|bandages?|dressing|sutures?|sterile|supply kit|supplies|tray|swabs?)\b/i;
const isProcedure = (l: ProviderLine) => (!!l.code && /^\d{5}$/.test(l.code) && Number(l.code) >= 10000 && Number(l.code) <= 69999) || /\b(surgery|procedure|operating room|repair|excision|biopsy|endoscopy)\b/i.test(l.description);
const isSupply = (l: ProviderLine) => (!!l.code && SUPPLY_CODE.test(l.code)) || (!l.code && SUPPLY_WORDS.test(l.description) && !isProcedure(l));

export function unbundlingChecks(bill: ProviderBill): MedicalFinding[] {
  const f = (n: number) => fmt(n, bill.currency), out: MedicalFinding[] = [];
  for (const [panel, info] of Object.entries(PANELS)) {
    for (const parent of bill.lines.filter((l) => l.code === panel)) {
      for (const l of bill.lines) {
        if (l.id === parent.id || !l.code || !info.includes.includes(l.code) || (l.serviceDate && parent.serviceDate && l.serviceDate !== parent.serviceDate) || hasRepeatModifier(l)) continue;
        out.push({ id: `panel-${parent.id}-${l.id}`, kind: "unbundled_panel", title: `${l.code} billed separately from panel ${panel} (${info.name})`, ...one(l), proof: [`Panel ${panel} (${f(parent.amountMinor)}) already includes ${l.code}`, `Separate ${l.code} charge = ${f(l.amountMinor)}`] });
      }
    }
  }
  const procDates = new Set(bill.lines.filter(isProcedure).map((l) => l.serviceDate ?? ""));
  for (const l of bill.lines) {
    if (!isSupply(l) || !procDates.has(l.serviceDate ?? "")) continue;
    out.push({ id: `supply-${l.id}`, kind: "unbundled_supply", title: `Routine supply "${l.description}" billed alongside a procedure`, ...one(l), proof: [`A procedure is billed on ${l.serviceDate || "the same bill"}; routine supplies are normally part of it`, `Separate supply charge = ${f(l.amountMinor)}`] });
  }
  return out;
}

/** Time-based lines: units × minutes per unit against the minutes documented that day (one started unit allowed), and never more than 24 hours a day. */
export function timeUnitChecks(bill: ProviderBill): MedicalFinding[] {
  const f = (n: number) => fmt(n, bill.currency), out: MedicalFinding[] = [];
  const byDate = new Map<string, ProviderLine[]>();
  for (const l of bill.lines) if (l.unitMinutes && l.serviceDate) byDate.set(l.serviceDate, [...(byDate.get(l.serviceDate) ?? []), l]);
  for (const [date, ls] of byDate) {
    const billed = sum(ls.map((l) => l.units * l.unitMinutes!)), unit = Math.min(...ls.map((l) => l.unitMinutes!));
    const documented = bill.documentedMinutes?.[date];
    const limit = Math.min(1440, documented !== undefined ? documented + unit - 1 : 1440); // never more than a day, whatever was documented
    if (billed <= limit) continue;
    let overMin = billed - limit, amount = 0; // minutes beyond what is allowed; each line gives up whole units of its own length
    const lineAmounts: Record<string, number> = {};
    const proof = [`Billed ${ls.map((l) => `${l.units} × ${l.unitMinutes} min`).join(" + ")} = ${billed} min on ${date}`, documented !== undefined ? `Documented ${documented} min; one started unit allowed, so up to ${limit} min` : "More than 1,440 minutes (24 hours) in one day"];
    for (const l of [...ls].reverse()) { // the last lines give up their units first, whole units only
      if (overMin <= 0) break;
      const take = Math.min(Math.ceil(overMin / l.unitMinutes!), l.units), part = mulDiv(l.amountMinor, take, l.units);
      amount += part; overMin -= take * l.unitMinutes!; lineAmounts[l.id] = part;
      proof.push(`${l.description}: ${f(l.amountMinor)} × ${take} ÷ ${l.units} = ${f(part)} for ${take} extra unit${take === 1 ? "" : "s"}`);
    }
    out.push({ id: `time-${date}`, kind: "time_unit_overrun", title: `Time billed on ${date} exceeds documented time`, amountMinor: amount, lineIds: Object.keys(lineAmounts), lineAmounts, proof: [...proof, `Total questioned = ${f(amount)}`] });
  }
  return out;
}

const DISCHARGE_OK = /discharge (summary|instructions|day management)|^9923[89]$/i;
export function stayDateChecks(bill: ProviderBill): MedicalFinding[] {
  const f = (n: number) => fmt(n, bill.currency), out: MedicalFinding[] = [];
  for (const l of bill.lines) {
    if (!l.serviceDate) continue;
    if (bill.dischargeDate && l.serviceDate > bill.dischargeDate && !DISCHARGE_OK.test(l.description) && !DISCHARGE_OK.test(l.code ?? ""))
      out.push({ id: `after-discharge-${l.id}`, kind: "after_discharge", title: `Charge dated ${l.serviceDate}, after discharge on ${bill.dischargeDate}`, ...one(l), proof: [`${l.serviceDate} is after ${bill.dischargeDate}`, `Charge = ${f(l.amountMinor)}`] });
    else if (bill.admitDate && l.serviceDate < bill.admitDate)
      out.push({ id: `before-admission-${l.id}`, kind: "before_admission", title: `Charge dated ${l.serviceDate}, before admission on ${bill.admitDate}`, ...one(l), proof: [`${l.serviceDate} is before ${bill.admitDate}`, `Charge = ${f(l.amountMinor)}`] });
  }
  return out;
}

// ───────── Room days ─────────
// Adapted from MAcemek/medical-bill-checker, src/checks/room-days.ts (MIT, see THIRD_PARTY_NOTICES.md).

const ROOM_LINE = /\b(?:room (?:and|&) board|r ?& ?b|semi-?private|private room|ward room|room charge|med(?:ical)?\/surg(?:ical)? room|icu room|intensive care room|nursery room)\b/i;
/** Room and board is usually charged per night, so the discharge day is not billed. A same-day stay is 1 day. */
export function roomDayChecks(bill: ProviderBill): MedicalFinding[] {
  const rooms = bill.lines.filter((l) => ROOM_LINE.test(l.description));
  const from = Date.parse(bill.admitDate ?? ""), to = Date.parse(bill.dischargeDate ?? "");
  if (!rooms.length || !(to >= from)) return [];
  const allowed = Math.max(1, Math.round((to - from) / 86_400_000));
  const billed = sum(rooms.map((l) => l.units));
  if (billed <= allowed) return [];
  const total = sum(rooms.map((l) => l.amountMinor)), amount = mulDiv(total, billed - allowed, billed);
  if (amount <= 0) return [];
  const lineAmounts: Record<string, number> = {};
  let left = amount;
  // A night dated after discharge is the one to question first, so both checks land on the same line and it counts once.
  const late = (l: ProviderLine) => Number(!!l.serviceDate && l.serviceDate > bill.dischargeDate!);
  for (const l of [...rooms].reverse().sort((a, b) => late(b) - late(a))) { const part = Math.min(left, l.amountMinor); if (part > 0) lineAmounts[l.id] = part; left -= Math.max(0, part); }
  const f = (n: number) => fmt(n, bill.currency);
  return [{ id: "room-days", kind: "room_days", title: `${billed} room days billed for a ${allowed}-day stay`, amountMinor: amount, lineIds: Object.keys(lineAmounts), lineAmounts,
    proof: [`Admitted ${bill.admitDate}, discharged ${bill.dischargeDate}: usually ${allowed} day${allowed === 1 ? "" : "s"}`, `Billed ${billed} room days for ${f(total)}`, `${f(total)} × ${billed - allowed} ÷ ${billed} = ${f(amount)} to ask about. A change of room or unit on one day can explain it.`] }];
}

// ───────── Summary bills ─────────

export interface SummaryVerdict { vague: boolean; reasons: string[] }
const GENERIC = /^(hospital|medical|professional|services?|charges?|pharmacy|lab(oratory)?|radiology|room\s*(&|and)?\s*board|supplies|miscellaneous|misc|other|total|balance|statement|physician|ancillary|surgical|clinic)\b/i;
const SUMMARY_WORDS = /summary (of charges|bill|statement)|statement of account|balance forward|account summary|total charges/i;

/** A bill with no service codes is a summary; the other signals say how little it shows. An itemised bill with codes is never vague. */
export function detectSummaryBill(bill: ProviderBill): SummaryVerdict {
  const lines = bill.lines, reasons: string[] = [];
  if (lines.some((l) => l.code)) return { vague: false, reasons: [] };
  reasons.push("No line carries a CPT, HCPCS or other service code");
  if (lines.every((l) => !l.serviceDate)) reasons.push("No line has a date of service");
  if (lines.length <= 2) reasons.push(`Only ${lines.length} line${lines.length === 1 ? "" : "s"} for the whole charge`);
  if (lines.length > 0 && lines.filter((l) => GENERIC.test(l.description.trim())).length * 2 >= lines.length) reasons.push("Lines are broad categories (for example \"Pharmacy\" or \"Room and board\")");
  if (SUMMARY_WORDS.test(bill.text ?? "")) reasons.push("The bill calls itself a summary or statement of account");
  return { vague: reasons.length >= 3, reasons };
}

// ───────── All checks ─────────

export interface MedicalAuditResult {
  findings: MedicalFinding[];
  summary: SummaryVerdict;
  /** From the EOB comparison (what you owe less than asked). */
  statementMinor: number;
  /** From line-level checks, each line counted once. May overlap with `statementMinor`, so the two are not added. */
  linesMinor: number;
}

/**
 * What the statement-level findings come to. A patient balance that is too high and an insurer payment that was never credited are two
 * ways of seeing the same money, so the larger of the two stands rather than their sum. Other statement-level amounts add.
 */
export function statementLevelMinor(findings: MedicalFinding[]): number {
  const stmt = findings.filter((x) => !x.lineAmounts && x.kind !== "eob_inconsistent" && x.amountMinor > 0);
  const overlap = stmt.filter((x) => x.kind === "patient_responsibility_mismatch" || x.kind === "balance_billing" || x.kind === "uncredited_insurer_payment" || x.kind === "partial_writeoff" || x.kind === "episode_balance_excess" || x.kind === "estimate_exceeded");
  // Write-off shortfalls on different codes are separate money and add; they only overlap the other kinds.
  const writeOffs = overlap.filter((x) => x.kind === "partial_writeoff").reduce((a, x) => a + x.amountMinor, 0);
  return Math.max(0, writeOffs, ...overlap.filter((x) => x.kind !== "partial_writeoff").map((x) => x.amountMinor)) + stmt.filter((x) => !overlap.includes(x)).reduce((a, x) => a + x.amountMinor, 0);
}

export function runMedicalAudit(bill: ProviderBill, eob?: Eob, history: { code: string; units: number }[] = [], estimate?: Estimate): MedicalAuditResult {
  const findings = [...(eob ? [...reconcileEob(bill, eob), ...adjustmentChecks(bill, eob), ...deniedClaimChecks(bill, eob), ...lineMatchChecks(bill, eob)] : []), ...(estimate ? auditEstimate(estimate, bill) : []), ...duplicateAndUnitChecks(bill, history), ...unbundlingChecks(bill), ...timeUnitChecks(bill), ...stayDateChecks(bill), ...roomDayChecks(bill), ...codingChecks(bill, eob)];
  const perLine = new Map<string, number>();
  let statement = 0;
  for (const x of findings) {
    if (x.lineAmounts) for (const [id, a] of Object.entries(x.lineAmounts)) perLine.set(id, Math.max(perLine.get(id) ?? 0, a));
  }
  statement = statementLevelMinor(findings);
  return { findings, summary: detectSummaryBill(bill), statementMinor: statement, linesMinor: sum([...perLine.values()]) };
}
