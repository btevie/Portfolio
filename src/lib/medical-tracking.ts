import { D, Decimal, formatMoney, isValidDecimal } from "./audit/money";
import { sumMinor } from "./grounding/minor-math";
import { daysBetween, parseISO } from "./audit/normalize";
import { fmtDate } from "./format";
import type { Invoice, ISODate, MedicalBill, MedicalDeadline, MedicalPlan, MedicalVisitStatement } from "./types";

/**
 * Medical-bill tracking. Everything here is something the user recorded; nothing is read from an insurer and nothing is
 * sent anywhere. "Checked" means "the user says they looked at that document", never "the bill is correct". Drafted
 * requests are text for the user to send themselves, and they contain no diagnosis, patient name or account number.
 */
export const STALE_STATEMENT_DAYS = 90;
export const emptyMedical = (): MedicalBill => ({ deadlines: [] });

export const CHECKS = [
  { key: "itemised", field: "itemisedReceivedOn", short: "itemised bill not received yet", label: "I received an itemised bill", why: "It lists each service and its code, so you can see what you are being charged for." },
  { key: "statement", field: "statementCheckedOn", short: "insurer statement not matched yet", label: "I matched my insurer statement (Vergoedingsoverzicht / EOB) to this bill", why: "The insurer statement (Vergoedingsoverzicht / EOB) says what you are responsible for. It is not a bill." },
] as const;

// ───────── What the bill itself already shows ─────────

/** Dutch tariff (prestatie) codes on dental bills, such as C002 or X10. */
const TARIFF_CODE = /\b(?:[ACEFGHMPRTUVX]\d{2}|C00\d)\b/;
const SUMMARY_LINE = /^\s*(?:sub)?tota(?:al|l)\b|amount due|te betalen|^\s*balance\b/i;
type Detail = Pick<Invoice, "lineItems" | "vendorName" | "currency" | "date" | "extraction">;
export const isDutchDental = (inv: Pick<Invoice, "vendorName" | "currency">) => inv.currency === "EUR" && /tandarts|mondzorg|mondhygi|orthodont/i.test(inv.vendorName);

/** The bill counts as itemised when it names two or more separate services, or, on a Dutch dental bill, one with a tariff code. A total on its own does not. */
export function billDetail(inv: Detail): { itemised: boolean; codes: boolean; lines: number } {
  const named = inv.extraction === "mock" ? [] : inv.lineItems.filter((l) => l.kind === "item" && /\p{L}{3}/u.test(l.description) && !SUMMARY_LINE.test(l.description));
  const codes = named.some((l) => TARIFF_CODE.test(l.description));
  return { itemised: named.length >= 2 || (codes && isDutchDental(inv)), codes, lines: named.length }; // outside Dutch dental bills, "T12" or "E50" is not a tariff code
}

/** The saved checks, with "itemised bill" already ticked when the bill shows its own lines and the person has not said otherwise. Never saved. */
export function withDetected(inv: Detail, m: MedicalBill): MedicalBill {
  return !m.itemisedReceivedOn && !m.itemisedNotReceived && billDetail(inv).itemised ? { ...m, itemisedReceivedOn: inv.date, itemisedDetected: true } : m;
}

export const missingChecks = (m: MedicalBill): string[] => CHECKS.filter((c) => !m[c.field]).map((c) => c.label);
export const missingShort = (m: MedicalBill): string[] => CHECKS.filter((c) => !m[c.field]).map((c) => c.short);
export const allChecked = (m: MedicalBill) => missingChecks(m).length === 0;
/** A medical bill waits in the pay run until both checks are ticked, or the user chooses to pay anyway. */
export const needsChecks = (m: MedicalBill | undefined) => Boolean(m) && !allChecked(m!) && !m!.payAnywayOn;

export interface Gap {
  kind: "bill_higher" | "bill_lower" | "match";
  /** Always positive: how far apart the bill and the statement figure are. */
  amount: Decimal;
  statementAgeDays: number | null;
  stale: boolean;
  text: string;
}

/** Bill total against "patient responsibility" from the insurer's statement. A comparison of two numbers the user gave, in one currency. */
export function insurerGap(inv: Pick<Invoice, "total" | "currency">, m: MedicalBill, asOf: ISODate): Gap | null {
  if (!m.patientResponsibility || !isValidDecimal(m.patientResponsibility)) return null;
  const owed = D(m.patientResponsibility), total = D(inv.total);
  const diff = total.minus(owed);
  const age = m.statementDate && parseISO(m.statementDate) !== null && parseISO(asOf) !== null ? daysBetween(parseISO(m.statementDate)!, parseISO(asOf)!) : null;
  const stale = age !== null && age > STALE_STATEMENT_DAYS;
  const money = (v: Decimal) => formatMoney(v, inv.currency);
  const staleNote = stale ? ` Your statement is ${age} days old, so the figures may have changed.` : "";
  if (diff.abs().lte("0.005")) return { kind: "match", amount: D(0), statementAgeDays: age, stale, text: `The bill and the patient responsibility on your insurer statement match (${money(total)}).${staleNote}` };
  if (diff.gt(0)) return { kind: "bill_higher", amount: diff, statementAgeDays: age, stale, text: `The bill asks for ${money(total)}, which is ${money(diff)} more than the patient responsibility on your insurer statement (${money(owed)}). That can be a deductible, coinsurance, a later adjustment or a mistake, so it is worth asking the provider to explain. Not confirmed.${staleNote}` };
  return { kind: "bill_lower", amount: diff.abs(), statementAgeDays: age, stale, text: `The bill is ${money(diff.abs())} lower than the patient responsibility on your insurer statement (${money(owed)}). That may reflect a payment or an adjustment.${staleNote}` };
}

export type NextStepKey = "itemised" | "statement" | "enter_figure" | "ask_difference" | "pay_or_note";
export interface NextStep { key: NextStepKey; title: string; detail: string }

/** One next step, worked out from what the user has recorded. */
export function nextStep(inv: Pick<Invoice, "total" | "currency">, m: MedicalBill, asOf: ISODate): NextStep {
  if (!m.itemisedReceivedOn) return { key: "itemised", title: "Ask for an itemised bill", detail: "It lists every service and its code. Without it, the total cannot be checked." };
  if (!m.statementCheckedOn) return { key: "statement", title: "Match your insurer statement to this bill", detail: "Find the statement (Vergoedingsoverzicht / EOB) for this visit. It says what you are responsible for. It is not a bill." };
  const gap = insurerGap(inv, m, asOf);
  if (!gap) return { key: "enter_figure", title: "Enter what your insurer statement says you owe", detail: "Look for \"patient responsibility\". Overbill compares it with the bill." };
  if (gap.kind === "bill_higher") return { key: "ask_difference", title: "Ask the provider to explain the difference", detail: "The bill is higher than the patient responsibility on your statement. The comparison is below." };
  return { key: "pay_or_note", title: "Pay what you have confirmed, and note any deadlines", detail: "Add any dates from letters below, with where each came from." };
}

export type DeadlineStatus = "overdue" | "soon" | "later";
export function deadlineState(d: MedicalDeadline, asOf: ISODate, soonDays = 7): { days: number; status: DeadlineStatus } {
  const days = daysBetween(parseISO(asOf) ?? 0, parseISO(d.date) ?? 0);
  return { days, status: days < 0 ? "overdue" : days <= soonDays ? "soon" : "later" };
}
export const deadlineWhen = (days: number) => days < 0 ? `${-days} day${days === -1 ? "" : "s"} ago` : days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`;

export interface DeadlineInput { date: string; label: string; source: string }
/** A deadline always carries where it came from. Overbill never works one out. */
export function validateDeadline(i: DeadlineInput): string | null {
  if (parseISO(i.date) === null) return "Enter a valid date.";
  if (!i.label.trim()) return "Say what the date is for, for example \"appeal window ends\".";
  if (!i.source.trim()) return "Say where this date came from, for example \"collection letter dated 3 Nov\". Overbill does not work dates out for you.";
  if (i.label.length > 120 || i.source.length > 200) return "Keep the label under 120 and the source under 200 characters.";
  return null;
}

export function validateMedicalPatch(p: Partial<MedicalBill>, asOf: ISODate): string | null {
  if (p.patientResponsibility !== undefined && p.patientResponsibility !== "" && (!isValidDecimal(p.patientResponsibility) || p.patientResponsibility.trim().startsWith("-"))) return "Enter the patient responsibility as an amount, like 120.50.";
  if (p.statementDate && (parseISO(p.statementDate) === null || p.statementDate > asOf)) return "Enter the date printed on the statement (not in the future).";
  if (p.forPerson !== undefined && p.forPerson.length > 60) return "Keep the name under 60 characters.";
  if (p.visit !== undefined && p.visit.length > 80) return "Keep the visit label under 80 characters.";
  if (p.eobLines !== undefined && (p.eobLines.length > 60 || p.eobLines.some((l) => validateEobLine(l) !== null))) return "One of the statement lines is not valid.";
  return null;
}

export type RequestKind = "itemised" | "hold";
export interface MedicalRequest { subject: string; message: string; /** Shown next to the draft, not part of it. */ notes: string[] }

/**
 * Drafts a request for the user to send. No diagnosis, patient name or account number is included: the user fills in the
 * placeholder. It is a request, never a legal demand, and it does not cite any law.
 */
export function buildMedicalRequest(kind: RequestKind, inv: Pick<Invoice, "vendorName" | "number" | "date" | "dueDate" | "total" | "currency">, m: MedicalBill, sender: string, opts: { includeStatementFigure?: boolean } = {}): MedicalRequest {
  const money = (v: string) => formatMoney(v, inv.currency);
  const ref = `bill ${inv.number} dated ${fmtDate(inv.date)} for ${money(inv.total)}`;
  const figure = opts.includeStatementFigure && m.patientResponsibility ? [`My insurer's statement shows patient responsibility of ${money(m.patientResponsibility)}${m.statementDate ? ` (statement dated ${fmtDate(m.statementDate)})` : ""}, so I would like to understand the difference.`] : [];
  const close = ["Thank you,", sender.trim() || "[Your name]"];
  if (kind === "itemised") {
    const codes = isDutchDental(inv) ? " (the UPT tariff codes, such as C002 or X10)" : "";
    return {
      subject: `Request for an itemised bill: ${inv.number}`,
      message: ["Hello,", "", `I received ${ref}. My account reference is [account number].`, "", `Could you please send an itemised bill that shows each service, its billing code${codes}, the date of service and the amount charged, together with any insurance payments or adjustments that have been applied?`, ...(figure.length ? ["", ...figure] : []), "", "I would like to review it before paying.", "", ...close].join("\n"),
      notes: ["Fill in your account reference yourself. The draft has no patient name, diagnosis or account number.", "Overbill never sends this. Send it through the provider's usual channel."],
    };
  }
  return {
    subject: `Request to hold account while a bill is reviewed: ${inv.number}`,
    message: ["Hello,", "", `I am reviewing ${ref}. My account reference is [account number].`, "", "I have asked, or am asking, for an itemised bill and I am checking it against my insurer's statement.", ...(figure.length ? ["", ...figure] : []), "", `Could you please put this account on hold, and not refer it to a collection agency, while I complete my review? The due date is ${fmtDate(inv.dueDate)}. I will pay any amount I confirm is owed, and I will contact you again by [date].`, "", "This is a request, not a legal demand. Please confirm in writing what you are able to do.", "", ...close].join("\n"),
      notes: ["A hold is a request, not a legal stay. The provider may refuse, and this does not stop the due date.", "If you can, pay any part you have already confirmed is owed.", "Overbill never sends this. Fill in the account reference and date yourself."],
    };
}

/** Plain-language meanings. Not legal or medical advice, and not specific to any country or plan. */
export const GLOSSARY: { term: string; meaning: string }[] = [
  { term: "Insurer statement (Vergoedingsoverzicht / EOB)", meaning: "A statement from your insurer about a claim. It says what was charged, what the insurer paid, and what you are responsible for. It is not a bill." },
  { term: "Patient responsibility", meaning: "The part of the charge your insurer's statement says you pay yourself." },
  { term: "Itemised bill", meaning: "A bill that lists each service with its code, date and price, not just a total." },
  { term: "Allowed amount", meaning: "The price your insurer agreed with an in-network provider. Providers often write off the rest." },
  { term: "Yearly deductible (Eigen risico)", meaning: "What you pay yourself each year before your insurance starts paying its share." },
  { term: "Coinsurance", meaning: "Your percentage share of a covered cost after the deductible, for example 20%." },
  { term: "Copay", meaning: "A fixed amount you pay for a visit or service." },
  { term: "Out-of-network", meaning: "A provider without an agreed price with your insurer. Bills can be higher, so check what your plan says." },
  { term: "Balance billing", meaning: "When a provider bills you for the difference between its charge and what your insurer allowed. Whether that is permitted depends on your plan and where you live." },
  { term: "Billing code (CPT, HCPCS, UPT)", meaning: "A short code for a service (UPT codes are the Dutch dental ones, such as C002 or X10). The same code twice on one bill is worth asking about, since it may be correct." },
  { term: "Collections", meaning: "When a provider passes an unpaid bill to a collection agency. Ask the provider what stage your bill is at." },
];

// ───────── Statement lines ─────────

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export interface LineRow {
  label: string;
  kind: "paired" | "bill_only" | "statement_only";
  billAmount?: string;
  statementAmount?: string;
  allowedAmount?: string;
  /** Positive when the billed charge is above the insurer-entered allowed amount. */
  aboveAllowed?: string;
  /** Positive when the bill asks for more than the statement says the patient owes. */
  difference?: string;
  note: string;
}
export interface LineComparison {
  rows: LineRow[];
  billLinesTotal: string;
  statementTotal: string;
  /** Statement lines that could not be matched to a bill line: the totals still compare, the rows just cannot be paired. */
  unpaired: number;
}

/**
 * Pairs the bill's lines with lines typed from the insurer's statement, by billing code if both have one, otherwise by exact
 * description. A line that cannot be paired is shown as such, never guessed at.
 */
export function compareStatementLines(inv: Pick<Invoice, "lineItems" | "currency">, m: MedicalBill): LineComparison | null {
  const eob = m.eobLines ?? [];
  if (eob.length === 0) return null;
  const used = new Set<string>();
  const rows: LineRow[] = [];
  const money = (v: Decimal.Value) => formatMoney(v, inv.currency);
  for (const l of inv.lineItems) {
    const code = lineCode(l.description);
    const hit = eob.find((e) => !used.has(e.id) && ((code && e.code && e.code.toUpperCase() === code) || norm(e.label) === norm(l.description)));
    if (!hit) { rows.push({ label: l.description, kind: "bill_only", billAmount: l.total, note: "Not found on the statement lines you typed. It may be on another page, or not covered." }); continue; }
    used.add(hit.id);
    const diff = D(l.total).minus(D(hit.patientOwes));
    const aboveAllowed = hit.allowed?.trim() ? D(l.total).minus(D(hit.allowed)).toFixed(2) : undefined;
    const allowedNote = aboveAllowed !== undefined && D(aboveAllowed).gt(0)
      ? ` The billed charge is ${money(aboveAllowed)} above the allowed amount; ask whether this balance may be billed to you. This comparison does not account for payments or coverage.`
      : aboveAllowed !== undefined && D(aboveAllowed).lt(0)
        ? ` The billed charge is ${money(D(aboveAllowed).abs())} below the allowed amount entered.` : "";
    rows.push({ label: l.description, kind: "paired", billAmount: l.total, statementAmount: hit.patientOwes, allowedAmount: hit.allowed?.trim() || undefined, aboveAllowed, difference: diff.toFixed(2),
      note: (diff.abs().lte("0.005") ? "Matches." : diff.gt(0) ? `The bill asks ${money(diff)} more than the statement says you owe for this line. Worth asking about.` : `The bill is ${money(diff.abs())} lower than the statement for this line. That may reflect a payment or adjustment.`) + allowedNote });
  }
  for (const e of eob) if (!used.has(e.id)) rows.push({ label: e.label, kind: "statement_only", statementAmount: e.patientOwes, note: "On the statement but not matched to a line on the bill." });
  return {
    rows,
    billLinesTotal: sumMinor(inv.lineItems.map((l) => l.total), inv.currency),
    statementTotal: sumMinor(eob.map((e) => e.patientOwes), inv.currency),
    unpaired: rows.filter((r) => r.kind !== "paired").length,
  };
}

export function validateEobLine(l: { label: string; code?: string; patientOwes: string; allowed?: string }): string | null {
  if (l.allowed?.trim() && (!isValidDecimal(l.allowed) || l.allowed.trim().startsWith("-"))) return "Enter the allowed amount like 80.00, or leave it empty.";
  if (!l.label.trim()) return "Describe the line, for example \"Blood test\".";
  if (l.label.length > 120) return "Keep the description under 120 characters.";
  if (l.code && !/^[A-Za-z0-9]{3,8}$/.test(l.code.trim())) return "A billing code is 3 to 8 letters or digits, like 80053.";
  if (!isValidDecimal(l.patientOwes) || l.patientOwes.trim().startsWith("-")) return "Enter what the statement says you owe for this line, like 12.50 (0 is fine).";
  return null;
}

// ───────── Billing codes ─────────

export const CODE_CHECKS_ASOF = "2026-11-28";
export const CODE_CHECKS_SOURCE = "CMS NCCI Policy Manual (2026): the National Correct Coding Initiative pairs each lab panel code with the individual tests the panel already includes. Check the quarterly NCCI table for your payer.";

/** The standard lab panels and the individual tests they include. Short on purpose: only widely known definitions. */
export const PANELS: Record<string, { name: string; includes: string[] }> = {
  "80048": { name: "basic metabolic panel", includes: ["82947", "84520", "82565", "84295", "84132", "82435", "82374", "82310"] },
  "80053": { name: "comprehensive metabolic panel", includes: ["82947", "84520", "82565", "84295", "84132", "82435", "82374", "82310", "82040", "82247", "84075", "84460", "84450", "84155"] },
  "80061": { name: "lipid panel", includes: ["82465", "84478", "83718"] },
};
const OFFICE_VISIT = /^992(0[2-5]|1[1-5])$/;

/** A billing code (5 digits, or a letter and 4 digits) at the start of a line or standing alone in it. Null if none. */
export function lineCode(description: string): string | null {
  const m = /(?:^|[\s(\[#:-])([A-Z]\d{4}|\d{5})(?=$|[\s)\]:,.-])/i.exec(description);
  return m ? m[1].toUpperCase() : null;
}

export interface CodeNote { id: string; text: string }

/** Prompts about codes on the itemised bill. Each says what it saw and why it may be worth asking, and none says the bill is wrong. */
export function codeChecks(inv: Pick<Invoice, "lineItems">): CodeNote[] {
  const coded = inv.lineItems.map((l) => ({ l, code: lineCode(l.description) })).filter((x): x is { l: typeof x.l; code: string } => x.code !== null);
  const notes: CodeNote[] = [];
  const facilityFees = inv.lineItems.filter((l) => l.kind === "fee" && /facility|operating room|recovery room|emergency room|surgical center|procedure room/i.test(l.description));
  const feeGroups = new Map<string, number>();
  for (const l of facilityFees) {
    const key = `${norm(l.description)}|${D(l.total).toFixed(2)}`;
    feeGroups.set(key, (feeGroups.get(key) ?? 0) + 1);
  }
  for (const [key, count] of feeGroups) if (count > 1) {
    const label = key.split("|")[0];
    notes.push({ id: `facility-fee-${label}`, text: `The same facility-related fee appears ${count} times at the same amount. This can be correct if it covers separate services; ask what each charge covers.` });
  }
  const codes = coded.map((x) => x.code);
  for (const [panel, info] of Object.entries(PANELS)) {
    if (!codes.includes(panel)) continue;
    const both = info.includes.filter((c) => codes.includes(c));
    if (both.length) notes.push({ id: `panel-${panel}`, text: `Code ${panel} (${info.name}) is billed together with ${both.join(", ")}, tests that panel normally already includes. Worth asking whether each was a separate test.` });
  }
  const seen = new Map<string, number>();
  for (const c of codes) seen.set(c, (seen.get(c) ?? 0) + 1);
  for (const [c, n] of seen) if (n > 1) notes.push({ id: `repeat-${c}`, text: `Code ${c} appears ${n} times. It can be correct (more than one unit or visit), so confirm you received it ${n} times.` });
  const visits = [...new Set(codes.filter((c) => OFFICE_VISIT.test(c)))];
  if (visits.length > 1) notes.push({ id: "two-visits", text: `Two different office-visit codes (${visits.join(", ")}) are on one bill. Confirm you had two separate visits.` });
  return notes;
}

// ───────── Plan figures ─────────

export interface PlanReading { deductibleLeft: Decimal | null; outOfPocketLeft: Decimal | null; stale: boolean; notes: string[] }

export function readPlan(plan: MedicalPlan | undefined, currency: string, asOf: ISODate): PlanReading | null {
  if (!plan) return null;
  const left = (total?: string, met?: string) => (total && isValidDecimal(total) ? Decimal.max(D(total).minus(met && isValidDecimal(met) ? D(met) : D(0)), 0) : null);
  const age = plan.asOf && parseISO(plan.asOf) !== null && parseISO(asOf) !== null ? daysBetween(parseISO(plan.asOf)!, parseISO(asOf)!) : null;
  const notes: string[] = [];
  if (plan.currency !== currency) notes.push(`These plan figures are in ${plan.currency}, so they are not compared with this ${currency} bill.`);
  return { deductibleLeft: plan.currency === currency ? left(plan.deductible, plan.deductibleMet) : null, outOfPocketLeft: plan.currency === currency ? left(plan.outOfPocketMax, plan.outOfPocketMet) : null, stale: age !== null && age > STALE_STATEMENT_DAYS, notes };
}

/** Questions to ask when what you are asked to pay is more than the out-of-pocket maximum you have left. */
export function planQuestions(inv: Pick<Invoice, "total" | "currency">, m: MedicalBill, plan: MedicalPlan | undefined, asOf: ISODate): string[] {
  const r = readPlan(plan, inv.currency, asOf);
  if (!r) return [];
  const out = [...r.notes];
  const asked = D(m.patientResponsibility && isValidDecimal(m.patientResponsibility) ? m.patientResponsibility : inv.total);
  if (r.outOfPocketLeft !== null && asked.gt(r.outOfPocketLeft)) out.push(`You are asked to pay ${formatMoney(asked, inv.currency)}, but by your figures you have ${formatMoney(r.outOfPocketLeft, inv.currency)} left before your out-of-pocket maximum. Ask your insurer whether this bill counts toward it.${r.stale ? " Your plan figures are more than 90 days old, so check them first." : ""}`);
  if (r.deductibleLeft !== null && r.deductibleLeft.isZero() && plan?.deductible && D(plan.deductible).gt(0)) out.push("Your figures say the deductible is already met. If the statement still applies a deductible to this bill, ask why.");
  return out;
}

export function validatePlan(p: Partial<MedicalPlan>): string | null {
  for (const [k, v] of [["deductible", p.deductible], ["deductible met", p.deductibleMet], ["out-of-pocket maximum", p.outOfPocketMax], ["out-of-pocket so far", p.outOfPocketMet]] as const) if (v && (!isValidDecimal(v) || v.startsWith("-"))) return `Enter the ${k} as an amount, like 1500.00.`;
  if (p.year !== undefined && !(Number.isInteger(p.year) && p.year >= 2000 && p.year <= 2100)) return "Enter a plan year like 2026.";
  return null;
}

// ───────── Visits ─────────

export const visitKey = (label: string) => norm(label);

export interface VisitSummary { label: string; currency: string; bills: number; billsTotal: Decimal; figuresTotal: Decimal | null; billsWithoutFigure: number; visitFigure: string | null; gap: Decimal | null; text: string }

/** Bills sharing a visit label, in one currency, against the statement figures: per bill, or one figure for the whole visit. */
export function visitSummary(label: string, bills: { inv: Pick<Invoice, "total" | "currency">; med: MedicalBill }[], statement: MedicalVisitStatement | undefined): VisitSummary | null {
  if (bills.length === 0) return null;
  const currency = bills[0].inv.currency;
  const same = bills.filter((b) => b.inv.currency === currency);
  const billsTotal = same.reduce((a, b) => a.plus(D(b.inv.total)), D(0));
  const withFig = same.filter((b) => b.med.patientResponsibility && isValidDecimal(b.med.patientResponsibility));
  const visitFigure = statement?.patientResponsibility && isValidDecimal(statement.patientResponsibility) ? statement.patientResponsibility : null;
  const figuresTotal = visitFigure !== null ? D(visitFigure) : withFig.length ? withFig.reduce((a, b) => a.plus(D(b.med.patientResponsibility!)), D(0)) : null;
  const complete = visitFigure !== null || withFig.length === same.length;
  const gap = figuresTotal !== null && complete ? billsTotal.minus(figuresTotal) : null;
  const money = (v: Decimal) => formatMoney(v, currency);
  const mixed = same.length < bills.length ? ` ${bills.length - same.length} bill${bills.length - same.length === 1 ? " is" : "s are"} in another currency and left out.` : "";
  const text = gap === null
    ? `${same.length} bill${same.length === 1 ? "" : "s"} total ${money(billsTotal)}. Enter the statement figure to compare.${mixed}`
    : gap.abs().lte("0.005") ? `The ${same.length} bills (${money(billsTotal)}) match the statement figure.${mixed}`
    : gap.gt(0) ? `The ${same.length} bills total ${money(billsTotal)}, which is ${money(gap)} more than the statement figure (${money(figuresTotal!)}). Worth asking about; bills from one visit often arrive separately and adjust later.${mixed}`
    : `The ${same.length} bills total ${money(billsTotal)}, which is ${money(gap.abs())} less than the statement figure (${money(figuresTotal!)}). More bills may still be coming.${mixed}`;
  return { label, currency, bills: same.length, billsTotal, figuresTotal, billsWithoutFigure: same.length - withFig.length, visitFigure, gap, text };
}
