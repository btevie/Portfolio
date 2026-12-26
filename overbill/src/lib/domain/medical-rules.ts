import { fromInvoice } from "../medical-audit/adapter";
import { codingChecks } from "../medical-audit/coding";
import { D, Decimal, formatMoney, str2 } from "../audit/money";
import { toMinor } from "../engine/minor";
import { daysBetween, normalizeDescription, normalizeInvoiceNumber, parseISO } from "../audit/normalize";
import { makeFinding, lineTaxFactor, withTax } from "../audit/rules/util";
import type { AuditContext, Rule } from "../audit/types";
import { lineCode, PANELS } from "../medical-tracking";
import type { Invoice, InvoiceLineItem, MedicalBill } from "../types";

/** Kinds of facility or visit charge. Order matters: "emergency department facility fee" is a facility fee. */
const KINDS: [string, RegExp][] = [["facility fee", /facility fee|clinic fee|emergency (room|department)|spoedeisende hulp/i], ["room charge", /room charge|day (case|treatment) fee|ligdag/i], ["consultation", /consult(ation)?\b|office visit|polikliniek/i]];
const SERVICE_DATE = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})\b/;
const visitKeyOf = (l: InvoiceLineItem) => {
  const code = lineCode(l.description);
  const kind = KINDS.find(([, rx]) => rx.test(l.description))?.[0];
  if (!kind && !(code && /^992\d\d$/.test(code))) return null;
  return { what: code ?? kind!, date: SERVICE_DATE.exec(l.description)?.[1] ?? "" };
};
const norm = (s: string) => normalizeDescription(s);
const daysApart = (a: string, b: string) => { const x = parseISO(a), y = parseISO(b); return x === null || y === null ? 0 : Math.abs(daysBetween(x, y)); };

export interface BalanceRow { lineId: string; label: string; billedCents: number; allowedCents: number; excessCents: number }

/** Lines whose billed amount is above the allowed amount the person typed from the matching insurer statement line. */
export function balanceBilling(inv: Pick<Invoice, "lineItems">, m: MedicalBill | undefined): BalanceRow[] {
  const used = new Set<string>(), out: BalanceRow[] = [];
  for (const l of inv.lineItems) {
    const code = lineCode(l.description);
    const free = (m?.eobLines ?? []).filter((x) => !used.has(x.id));
    const byCode = code ? free.filter((x) => x.code?.toUpperCase() === code) : [];
    // Identical wording first; a code only when it points at one line. Order never decides.
    const e = free.find((x) => norm(x.label) === norm(l.description)) ?? (byCode.length === 1 ? byCode[0] : undefined);
    if (!e) continue;
    used.add(e.id);
    if (e.allowed === undefined) continue;
    const billed = Number(toMinor(l.total, "EUR")), allowed = Number(toMinor(e.allowed, "EUR"));
    if (billed > allowed) out.push({ lineId: l.id, label: l.description, billedCents: billed, allowedCents: allowed, excessCents: billed - allowed });
  }
  return out;
}

export const medicalRules: Rule = (inv: Invoice, ctx: AuditContext) => {
  if (!inv.medical) return [];
  const m = (v: Decimal.Value) => formatMoney(v, inv.currency);
  const out: ReturnType<Rule> = [];
  const flagged = new Set<string>();
  const add = (l: InvoiceLineItem, kind: string, ruleId: "duplicate_line" | "contract_rate", amount: Decimal, f: { title: string; explanation: string; expected: string; evidence: string[]; action: string; tax?: boolean }) => {
    if (ctx.config.disabledRules.includes(ruleId) || flagged.has(l.id) || amount.lte(0)) return;
    flagged.add(l.id);
    const risk = f.tax === false ? str2(amount) : withTax(amount, lineTaxFactor(inv, l.taxRate));
    out.push(makeFinding(inv, {
      ruleId, key: `dom-${kind}-line-${l.id}`, classification: "REVIEW_NEEDED", severity: "medium", title: f.title, explanation: f.explanation,
      expected: f.expected, actual: m(l.total), difference: m(risk), evidence: f.evidence, confidence: "medium",
      confidenceReason: "Based on codes, wording and figures on the bill; the service itself cannot be seen.",
      uncertainty: "Modifiers, separate visits or your plan's terms can make this correct.", recommendedAction: f.action, amountAtRisk: risk,
    }));
  };

  // Modifier and insurer-statement consistency: a question to ask, never money. Held to the unexpected-fee switch.
  const { bill, eob } = fromInvoice(inv, ctx.medical);
  if (!ctx.config.disabledRules.includes("unexpected_fee")) for (const c of codingChecks(bill, eob)) out.push(makeFinding(inv, {
    ruleId: "unexpected_fee", key: `dom-coding-${c.id}`, classification: "REVIEW_NEEDED", severity: "low", title: c.title, explanation: c.proof.join(" "),
    expected: "Codes that agree with each other and with the insurer's statement", actual: c.title, difference: "Coding check", evidence: c.proof, confidence: "low",
    confidenceReason: "Read from the codes printed on the bill and the statement lines you typed.", uncertainty: "Payer rules differ and the statement may be on more than one page.",
    recommendedAction: "Ask the provider's billing office and your insurer to confirm the coding.",
  }));

  // Balance billing first: the typed allowed amount is the strongest evidence.
  for (const r of balanceBilling(inv, ctx.medical)) {
    const l = inv.lineItems.find((x) => x.id === r.lineId)!;
    add(l, "balance", "contract_rate", D(r.excessCents).div(100), { title: `Billed above the allowed amount: "${l.description}"`, explanation: `The bill asks ${m(l.total)}; the statement figure you typed allows ${m(r.allowedCents / 100)}. In-network providers often must write off the difference.`, expected: m(r.allowedCents / 100), evidence: [`Line "${l.description}": billed ${l.total}`, `Insurer statement line, allowed amount: ${str2(D(r.allowedCents).div(100))}`], action: "Ask the provider to adjust to the allowed amount, and check with your insurer whether balance billing is permitted." });
  }
  const codes = inv.lineItems.map((l) => ({ l, code: lineCode(l.description) }));
  for (const [panel, info] of Object.entries(PANELS)) {
    const parent = codes.find((c) => c.code === panel);
    if (!parent) continue;
    for (const c of codes) if (c.code && info.includes.includes(c.code)) add(c.l, "unbundle", "duplicate_line", D(c.l.total), { title: `Possibly unbundled: ${c.code} is part of panel ${panel}`, explanation: `Panel ${panel} (${info.name}) normally already includes test ${c.code}, which is billed again on its own line.`, expected: `Included in ${panel}`, evidence: [`Line "${parent.l.description}": panel ${panel}`, `Line "${c.l.description}": component ${c.code}, ${c.l.total}`], action: "Ask whether this was a separate test (with a modifier) or should be removed." });
  }
  const seen = new Map<string, InvoiceLineItem>();
  for (const l of inv.lineItems) {
    const k = visitKeyOf(l);
    if (!k) continue;
    const key = `${k.what}|${k.date}`, first = seen.get(key);
    if (!first) { seen.set(key, l); continue; }
    // Two undated consultations may well be two specialists: without a date or a shared code there is nothing to tie them together.
    if (!k.date && k.what === "consultation") continue;
    // Identical lines are the duplicate-line rule's job; this covers the same visit described differently.
    if (norm(first.description) !== norm(l.description)) add(l, "visit", "duplicate_line", D(l.total), { title: `Second ${k.what} charge${k.date ? ` for ${k.date}` : ""}`, explanation: `Two lines charge for the same kind of facility or visit fee${k.date ? " on the same date" : ""}, worded differently.`, expected: "One charge per visit", evidence: [`Line "${first.description}": ${first.total}`, `Line "${l.description}": ${l.total}`], action: "Ask the provider to confirm two separate visits took place." });
  }
  // The same dated visit charge on another bill from this provider (only the later bill is flagged).
  const number = normalizeInvoiceNumber(inv.number);
  for (const l of inv.lineItems) {
    const k = visitKeyOf(l);
    if (!k?.date) continue;
    const other = ctx.invoices.find((o) => o.id !== inv.id && o.vendorId === inv.vendorId && o.currency === inv.currency && o.createdAt < inv.createdAt && normalizeInvoiceNumber(o.number) !== number && (o.total !== inv.total || daysApart(o.date, inv.date) > 31) // closer equal totals are the duplicate-invoice rule's job
     
      && o.lineItems.some((x) => { const ok = visitKeyOf(x); return ok && ok.what === k.what && ok.date === k.date && x.total === l.total; }));
    if (other) add(l, "visit-again", "duplicate_line", D(l.total), { title: `Visit charge for ${k.date} also on bill ${other.number}`, explanation: `Bill ${other.number} already charges ${m(l.total)} for the same ${k.what} on ${k.date}.`, expected: "Charged once", evidence: [`Line "${l.description}": ${l.total}`, `Also on bill ${other.number} dated ${other.date}`], action: "Ask the provider to remove one of the two charges." });
  }
  return out;
};
