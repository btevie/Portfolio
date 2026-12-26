import { cleanNicheTerms, cleanPayloads } from "../niche/validate";
import { bracketDepth, within } from "../../security/budget";
import { isCurrency } from "../currencies";
import { cleanAp, cleanDetails } from "../ap/validate";
import { cleanGuard } from "../guard/validate";
import { cleanForensic } from "../forensic/validate";
import { cleanActivity, cleanRetainers } from "../pro/validate";
import { MAX_CREDIT_EVENTS } from "../credits";
import { isValidDecimal, MAX_INT_DIGITS } from "../audit/money";
import { parseISO } from "../audit/normalize";
import { cleanIntake, DETAIL_LEVELS } from "../intake";
import type { AppState, ContractRate, CreditEvent, CreditRecord, FindingDecision, Invoice, InvoiceLineItem, MedicalBill, MedicalPlan, MedicalVisitStatement, RecoveryRecord, UserSettings, Vendor } from "../types";
import { createSeedState } from "./seed";
import { safeJsonParse } from "../safe-json";
import { SNOOZE_KEY } from "../polish";
import { validInvoiceIntegrity } from "../invoice-integrity";
import { proofIntact } from "../tariff-digest";

/**
 * localStorage is user- (and extension-, and same-origin-script-) writable, so stored state is untrusted input.
 * Each record is validated individually: bad records are dropped and counted, never rendered.
 * Only a structurally unusable top level makes the whole load fail (the caller then falls back to the demo seed).
 */
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max = 500): x is string => typeof x === "string" && x.length <= max;
const recordId = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(x);
// Credit notes are unsupported, so a negative amount in saved or restored data is never legitimate.
const dec = (x: unknown): x is string => typeof x === "string" && !x.trim().startsWith("-") && isValidDecimal(x);
/** A line figure may be negative (a credit or adjustment line); the magnitude still has to be a plain bounded decimal. */
const sdec = (x: unknown): x is string => typeof x === "string" && isValidDecimal(x.trim().replace(/^-/, ""));
const oneOf = <T extends string>(x: unknown, set: readonly T[]): x is T => typeof x === "string" && (set as readonly string[]).includes(x);
const optDec = (x: unknown) => x === undefined || dec(x);

const CATEGORIES = ["Medical", "Infrastructure", "Cloud usage", "Telecom", "Workspace", "Software", "Professional services", "Other"] as const;
const PAYMENT = ["unpaid", "paid", "overdue"] as const;
const RECOVERY = ["flagged", "disputed", "vendor_responded", "credit_issued", "recovered", "dismissed"] as const;
const DECISIONS = ["open", "confirmed", "dismissed", "resolved", "held"] as const;
const SENS = ["relaxed", "balanced", "strict"] as const;
const RULES = ["arithmetic", "tax", "duplicate_invoice", "duplicate_line", "dates", "price_history", "contract_rate", "unexpected_fee"] as const;
const DATE_FORMATS = ["dmy", "mdy", "iso", "long"] as const;
const MAX_LINES = 500;
/** Upper bounds on saved records, so a hand-edited or runaway backup cannot freeze the app. */
export const MAX_RECORDS = { invoices: 5000, vendors: 1000, contractRates: 2000, recovery: 5000 } as const;

function line(x: unknown): x is InvoiceLineItem {
  return isObj(x) && recordId(x.id) && str(x.description, 300) && sdec(x.quantity) && sdec(x.unitPrice) && sdec(x.total)
    && oneOf(x.kind, ["item", "fee"] as const) && optDec(x.taxRate)
    && (x.action === undefined || oneOf(x.action, ["pay", "hold", "dispute"] as const));
}

function lines(x: unknown): x is InvoiceLineItem[] {
  if (!Array.isArray(x) || x.length > MAX_LINES) return false;
  const ids = new Set<string>();
  for (const item of x) {
    if (!line(item) || ids.has(item.id)) return false;
    ids.add(item.id);
  }
  return true;
}

function invoice(x: unknown): x is Invoice {
  return isObj(x) && recordId(x.id) && recordId(x.vendorId) && str(x.vendorName, 200) && x.vendorName.trim().length > 0 && str(x.number, 100) && str(x.date, 40) && str(x.dueDate, 40)
    && isCurrency(x.currency) && lines(x.lineItems)
    && dec(x.subtotal) && dec(x.discounts) && dec(x.fees) && dec(x.taxAmount) && dec(x.total) && optDec(x.taxRate)
    && oneOf(x.paymentStatus, PAYMENT) && oneOf(x.source, ["demo", "upload"] as const) && Number.isFinite(x.createdAt)
    && (x.extraction === undefined || oneOf(x.extraction, ["mock", "csv", "text", "pdf", "ocr"] as const))
    && (x.medical === undefined || typeof x.medical === "boolean")
    && (x.taxRateByUser === undefined || typeof x.taxRateByUser === "boolean")
    && (x.figuresConfirmed === undefined || str(x.figuresConfirmed, 80))
    && (x.ocrConfidence === undefined || (typeof x.ocrConfidence === "number" && x.ocrConfidence >= 0 && x.ocrConfidence <= 100))
    && (x.readNotes === undefined || (Array.isArray(x.readNotes) && x.readNotes.length <= 10 && x.readNotes.every((n) => str(n, 300))))
    && (x.uncertainFields === undefined || (Array.isArray(x.uncertainFields) && x.uncertainFields.length <= 10 && x.uncertainFields.every((k) => str(k, 30))))
    && (x.unconfirmedFields === undefined || (Array.isArray(x.unconfirmedFields) && x.unconfirmedFields.length <= 10 && x.unconfirmedFields.every((k) => str(k, 30))))
    && (x.isCredit === undefined || typeof x.isCredit === "boolean");
}

function originOk(o: unknown): boolean {
  return isObj(o) && str(o.file, 200) && (o.read === undefined || oneOf(o.read, ["csv", "text", "pdf", "ocr"] as const))
    && Array.isArray(o.snippets) && o.snippets.length <= 20 && o.snippets.every((n) => isObj(n) && str(n.field, 40) && str(n.text, 400));
}

const amount = (v: unknown) => typeof v === "string" && /^\d{1,9}(\.\d{1,6})?$/.test(v);
const tariff = (t: unknown) => isObj(t) && str(t.match, 120) && isCurrency(t.currency) && (t.included === undefined || amount(t.included))
  && (t.promoPrice === undefined || amount(t.promoPrice)) && (t.promoEnds === undefined || (typeof t.promoEnds === "string" && parseISO(t.promoEnds) !== null))
  && Array.isArray(t.tiers) && t.tiers.length > 0 && t.tiers.length <= 20 && t.tiers.every((x) => isObj(x) && amount(x.price) && (x.upTo === undefined || amount(x.upTo)));

const optDay = (v: unknown) => v === undefined || (typeof v === "string" && v.length === 10 && parseISO(v) !== null);
const feeRule = (f: unknown) => isObj(f) && recordId(f.id) && str(f.match, 120) && f.match.trim().length > 0 && isCurrency(f.currency) && typeof f.allowed === "boolean"
  && (f.maxAmount === undefined || amount(f.maxAmount)) && optDay(f.validFrom) && optDay(f.validTo);

function vendor(x: unknown): x is Vendor {
  return isObj(x) && recordId(x.id) && str(x.name, 200) && x.name.trim().length > 0 && oneOf(x.category, CATEGORIES) && oneOf(x.billing, ["fixed", "variable"] as const)
    && optDec(x.expectedAmount) && (x.expectedCurrency === undefined || isCurrency(x.expectedCurrency))
    && (x.aliases === undefined || (Array.isArray(x.aliases) && x.aliases.length <= 20 && x.aliases.every((a) => str(a, 120) && a.trim().length > 0)))
    && optDay(x.lastUsedOn)
    && (x.ratePlans === undefined || (Array.isArray(x.ratePlans) && x.ratePlans.length <= 8 && x.ratePlans.every((p) => isObj(p) && str(p.name, 80) && str(p.tiers, 300)
      && [p.included, p.standingPerMonth, p.cashback].every((v) => v === undefined || amount(v)))))
    && isObj(x.monitoring) && typeof x.monitoring.enabled === "boolean" && typeof x.monitoring.notify === "boolean"
    && (x.contract === undefined || (isObj(x.contract)
      && (x.contract.renewalDate === undefined || (typeof x.contract.renewalDate === "string" && parseISO(x.contract.renewalDate) !== null))
      && (x.contract.noticeDays === undefined || (typeof x.contract.noticeDays === "number" && Number.isInteger(x.contract.noticeDays) && x.contract.noticeDays >= 0 && x.contract.noticeDays <= 999))
      && (x.contract.tariffs === undefined || (Array.isArray(x.contract.tariffs) && x.contract.tariffs.length <= 20 && x.contract.tariffs.every(tariff)))
      && (x.contract.feeRules === undefined || (Array.isArray(x.contract.feeRules) && x.contract.feeRules.length <= 100 && x.contract.feeRules.every(feeRule) && new Set(x.contract.feeRules.map((r) => (r as { id: string }).id)).size === x.contract.feeRules.length))
      && (x.contract.usage === undefined || (Array.isArray(x.contract.usage) && x.contract.usage.length <= 500 && x.contract.usage.every((u) => isObj(u) && typeof u.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(u.month) && str(u.match, 120) && amount(u.quantity))))
      && (x.contract.cancelledOn === undefined || (typeof x.contract.cancelledOn === "string" && parseISO(x.contract.cancelledOn) !== null))
      && (x.contract.minimumSpend === undefined || amount(x.contract.minimumSpend))
      && (x.contract.graceDays === undefined || (typeof x.contract.graceDays === "number" && Number.isInteger(x.contract.graceDays) && x.contract.graceDays >= 0 && x.contract.graceDays <= 90))
      && (x.contract.upliftCapPct === undefined || (typeof x.contract.upliftCapPct === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(x.contract.upliftCapPct)))));
}

function rate(x: unknown): x is ContractRate {
  return isObj(x) && recordId(x.id) && recordId(x.vendorId) && str(x.match, 200) && x.match.trim().length > 0 && dec(x.unitPrice) && str(x.unit, 50) && isCurrency(x.currency)
    && [x.validFrom, x.validTo].every((d) => d === undefined || (str(d, 10) && parseISO(d) !== null))
    && (x.promo === undefined || typeof x.promo === "boolean") && (x.exact === undefined || typeof x.exact === "boolean");
}

function recovery(x: unknown): x is RecoveryRecord {
  return isObj(x) && recordId(x.id) && recordId(x.vendorId) && str(x.vendorName, 200) && str(x.title, 300) && dec(x.amount) && isCurrency(x.currency)
    && oneOf(x.status, RECOVERY) && str(x.notes, 5000) && str(x.createdAt, 40) && parseISO(x.createdAt) !== null && str(x.updatedAt, 40) && parseISO(x.updatedAt) !== null
    && (x.invoiceId === undefined || recordId(x.invoiceId)) && (x.findingId === undefined || str(x.findingId, 600));
}

const EVENT_KINDS = ["opened", "note", "status", "disputed", "vendor_response", "counter_offer", "credit_issued", "applied", "received", "correction", "next_step", "deadline", "edit", "closed", "reopened"] as const;
const isoDate = (x: unknown): x is string => str(x, 40) && parseISO(x) !== null;

const qtyOk = (x: unknown) => x === undefined || (typeof x === "string" && /^\d{1,9}(\.\d{1,6})?$/.test(x));
function validApproved(x: unknown): boolean {
  return Array.isArray(x) && x.length <= 6 && x.every((d) => isObj(d) && str(d.id, 80) && oneOf(d.kind, ["quote", "po", "timesheet", "rate_card", "receipt"] as const) && str(d.name, 120) && isoDate(d.addedOn)
    && Array.isArray(d.lines) && d.lines.length <= 300 && d.lines.every((l) => isObj(l) && str(l.match, 120) && l.match.length > 0 && qtyOk(l.quantity) && qtyOk(l.unitPrice) && (l.unit === undefined || str(l.unit, 20))));
}

/** Niche audit terms kept on a vendor: malformed parts are dropped, the vendor is kept. */
function cleanVendorNiche(v: Vendor): Vendor {
  if (!v.contract || !("niche" in v.contract)) return v;
  const niche = cleanNicheTerms(v.contract.niche), { niche: _n, ...rest } = v.contract; void _n;
  return { ...v, contract: niche ? { ...rest, niche } : rest };
}

const PROOF_FIELDS = ["description", "quantity", "unitPrice", "total"] as const;
const whole = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
function validProofs(x: unknown): boolean {
  return Array.isArray(x) && x.length <= 500 && x.every((p) => isObj(p) && whole(p.line) && oneOf(p.confidence, ["high", "medium", "low"] as const)
    && (p.source === undefined || str(p.source, 200)) && (p.page === undefined || whole(p.page))
    && isObj(p.fields) && PROOF_FIELDS.every((f) => {
      const v = (p.fields as Obj)[f];
      if (!isObj(v) || !oneOf(v.tier, ["read", "inferred", "conflict"] as const)) return false;
      const s = v.span;
      return s === undefined || (isObj(s) && str(s.text, 2000) && whole(s.start) && whole(s.end) && (s.page === undefined || whole(s.page)));
    }));
}
const PATIENT_KEYS = ["charges", "adjustments", "insurerPaid", "allowed", "responsibility", "deductible", "copay", "coinsurance"];

/** Optional bill fields added later: a malformed one is removed, the bill itself is kept. */
export function cleanInvoiceExtras(i: Invoice): Invoice {
  const bad: (keyof Invoice)[] = [];
  if (i.paidAmount !== undefined && !(dec(i.paidAmount) && Number(i.paidAmount) > 0 && Number(i.paidAmount) < Number(i.total))) bad.push("paidAmount");
  if (i.layoutPrint !== undefined && !(typeof i.layoutPrint === "string" && /^[0-9a-z.]{1,600}$/.test(i.layoutPrint))) bad.push("layoutPrint");
  const fx: unknown = i.fx;
  if (fx !== undefined && !(isObj(fx) && isCurrency(fx.to) && dec(fx.rate) && Number(fx.rate) > 0 && str(fx.date, 12) && parseISO(fx.date) !== null && (fx.nowRate === undefined || (dec(fx.nowRate) && Number(fx.nowRate) > 0)) && (fx.nowDate === undefined || (str(fx.nowDate, 12) && parseISO(fx.nowDate) !== null)) && (fx.settledRate === undefined || (dec(fx.settledRate) && Number(fx.settledRate) > 0 && str(fx.settledDate, 12) && parseISO(fx.settledDate) !== null)))) bad.push("fx");
  const rt: unknown = i.retention;
  if (rt !== undefined && !(isObj(rt) && dec(rt.amount) && Number(rt.amount) > 0 && typeof rt.inTotal === "boolean" && (rt.rate === undefined || (dec(rt.rate) && Number(rt.rate) > 0 && Number(rt.rate) <= 100))
    && (rt.releaseOn === undefined || isoDate(rt.releaseOn)) && (rt.releasedOn === undefined || isoDate(rt.releasedOn)) && (rt.releasedAmount === undefined || (dec(rt.releasedAmount) && Number(rt.releasedAmount) <= Number(rt.amount))))) bad.push("retention");
  const fc: unknown = i.fxCharged;
  if (fc !== undefined && !(isObj(fc) && isCurrency(fc.from) && fc.from !== i.currency && dec(fc.amount) && Number(fc.amount) > 0 && dec(fc.rate) && Number(fc.rate) > 0 && (fc.refRate === undefined || (dec(fc.refRate) && Number(fc.refRate) > 0)) && (fc.refDate === undefined || isoDate(fc.refDate)))) bad.push("fxCharged");
  const ed: unknown = i.edits;
  if (ed !== undefined && !(isObj(ed) && Object.keys(ed).length <= 2000 && Object.entries(ed).every(([k, v]) => k !== "__proto__" && k.length <= 200 && isObj(v) && str(v.from, 300) && str(v.to, 300) && str(v.at, 12)))) bad.push("edits");
  if (i.excludeFromHistory !== undefined && typeof i.excludeFromHistory !== "boolean") bad.push("excludeFromHistory");
  if (i.paidOn !== undefined && !isoDate(i.paidOn)) bad.push("paidOn");
  if (i.postedOn !== undefined && !isoDate(i.postedOn)) bad.push("postedOn");
  if (i.settledOn !== undefined && !isoDate(i.settledOn)) bad.push("settledOn");
  if (i.paymentTerms !== undefined && !str(i.paymentTerms, 200)) bad.push("paymentTerms");
  const pm: unknown = i.promo;
  if (pm !== undefined && !(isObj(pm) && isoDate(pm.ends) && (pm.match === undefined || str(pm.match, 120)) && (pm.standardPrice === undefined || dec(pm.standardPrice)))) bad.push("promo");
  const vd: unknown = i.voided;
  if (vd !== undefined && !(isObj(vd) && isoDate(vd.on) && (vd.reason === undefined || str(vd.reason, 300)) && (vd.supersededBy === undefined || recordId(vd.supersededBy)))) bad.push("voided");
  if (i.recordKind !== undefined && !oneOf(i.recordKind, ["bill", "card", "statement"])) bad.push("recordKind");
  if (i.payDetails !== undefined && cleanDetails(i.payDetails) === null) bad.push("payDetails");
  if (i.integrity !== undefined && !validInvoiceIntegrity(i.integrity)) bad.push("integrity");
  if (i.payloads !== undefined && (cleanPayloads(i.payloads)?.length ?? -1) !== i.payloads.length) bad.push("payloads");
  if (i.approved !== undefined && !validApproved(i.approved)) bad.push("approved");
  if (i.origin !== undefined && !originOk(i.origin)) bad.push("origin");
  if (i.lineProofs !== undefined && !validProofs(i.lineProofs)) bad.push("lineProofs");
  for (const k of ["priorBalance", "priorPayments", "carriedDue"] as const) if (i[k] !== undefined && !(typeof i[k] === "string" && /^-?\d{1,12}(\.\d{1,6})?$/.test(i[k]!))) bad.push(k);
  const pf: unknown = i.patientFigures;
  if (pf !== undefined && !(isObj(pf) && Object.entries(pf).every(([k, v]) => PATIENT_KEYS.includes(k) && typeof v === "string" && /^-?\d{1,12}(\.\d{1,6})?$/.test(v)))) bad.push("patientFigures");
  if (i.sourceSha256 !== undefined && !(typeof i.sourceSha256 === "string" && /^[a-f0-9]{64}$/.test(i.sourceSha256))) bad.push("sourceSha256");
  const rs: unknown = i.resends;
  if (rs !== undefined && !(Array.isArray(rs) && rs.length <= 50 && rs.every((r) => isObj(r) && isoDate(r.on) && (r.file === undefined || str(r.file, 200)) && (r.sha256 === undefined || (typeof r.sha256 === "string" && /^[a-f0-9]{64}$/.test(r.sha256))) && (r.revisedTotal === undefined || (typeof r.revisedTotal === "string" && /^-?\d{1,15}(\.\d{1,6})?$/.test(r.revisedTotal)))))) bad.push("resends");
  if (!bad.length) return i;
  const out = { ...i };
  for (const k of bad) delete out[k];
  return out;
}

/** Optional tracking fields were added after the first release. Keep valid ones, drop malformed ones, never drop the record itself. */
export function cleanRecoveryExtras(r: RecoveryRecord): RecoveryRecord {
  const o = r as unknown as Obj;
  const out: Obj = { ...o };
  for (const k of ["confirmedAmount", "recoveredAmount", "appliedAmount"]) if (k in o && !dec(o[k])) delete out[k];
  if ("followUpDate" in o && !isoDate(o.followUpDate)) delete out.followUpDate;
  if ("nextStep" in o && !str(o.nextStep, 300)) delete out.nextStep;
  if ("deadline" in o) {
    const d = o.deadline;
    if (!(isObj(d) && isoDate(d.date) && str(d.label, 200) && str(d.source, 300))) delete out.deadline;
  }
  if ("events" in o) {
    out.events = Array.isArray(o.events)
      ? o.events.filter((e): e is Obj => isObj(e) && str(e.id, 64) && str(e.at, 40) && Number.isFinite(Date.parse(e.at)) && oneOf(e.kind, EVENT_KINDS) && str(e.text, 2000)
          && (e.amount === undefined || dec(e.amount)) && (e.reference === undefined || str(e.reference, 200)) && (e.date === undefined || isoDate(e.date))
          && (e.from === undefined || oneOf(e.from, RECOVERY)) && (e.to === undefined || oneOf(e.to, RECOVERY))).slice(-200)
      : undefined;
    if (out.events === undefined) delete out.events;
  }
  if ("proofs" in o) {
    if (Array.isArray(o.proofs)) out.proofs = o.proofs.filter((p): p is Obj => isObj(p) && oneOf(p.kind, ["bill", "credit", "rate", "fee"]) && recordId(p.id)).slice(0, 50);
    else delete out.proofs;
  }
  if ("source" in o && !oneOf(o.source, ["demo", "user"] as const)) delete out.source;
  if ("sentMessage" in o && !str(o.sentMessage, 4000)) delete out.sentMessage;
  if ("letterTone" in o && !oneOf(o.letterTone, ["polite", "firm", "formal"] as const)) delete out.letterTone;
  if ("tariffProof" in o && !proofIntact(o.tariffProof)) delete out.tariffProof;
  return out as unknown as RecoveryRecord;
}

const CREDIT_EVENTS = ["linked", "unlinked", "applied", "refunded", "reversed", "note"] as const;

function creditEvent(x: unknown): x is CreditEvent {
  if (!isObj(x) || !recordId(x.id) || !str(x.at, 40) || Number.isNaN(Date.parse(x.at)) || !oneOf(x.kind, CREDIT_EVENTS) || !str(x.text, 2000)) return false;
  if (!optDec(x.amount) || (x.date !== undefined && !(str(x.date, 40) && parseISO(x.date) !== null))) return false;
  if (x.reference !== undefined && !str(x.reference, 200)) return false;
  if (x.invoiceId !== undefined && !recordId(x.invoiceId)) return false;
  if (x.invoiceLabel !== undefined && !str(x.invoiceLabel, 400)) return false;
  if (x.reverses !== undefined && !recordId(x.reverses)) return false;
  if (x.confirmed !== undefined && typeof x.confirmed !== "boolean") return false;
  // A settlement without an amount, date, reference and confirmation could not have been recorded by the app, so it is not trusted.
  if ((x.kind === "applied" || x.kind === "refunded") && !(typeof x.amount === "string" && x.date && x.reference && x.confirmed === true)) return false;
  return true;
}

function creditRecord(x: unknown): x is CreditRecord {
  if (!isObj(x) || !recordId(x.id) || !recordId(x.creditId) || (x.relatedInvoiceId !== undefined && !recordId(x.relatedInvoiceId))) return false;
  if (!Array.isArray(x.events) || x.events.length > MAX_CREDIT_EVENTS || !x.events.every(creditEvent)) return false;
  return new Set(x.events.map((e: CreditEvent) => e.id)).size === x.events.length;
}

export const cleanTerms = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.flatMap((t) => (typeof t === "string" && t.trim().length >= 3 ? [t.trim().slice(0, 100)] : [])))].slice(0, 100) : []);

function settings(x: unknown): x is UserSettings {
  if (!isObj(x) || !isCurrency(x.currency) || !(oneOf(x.sensitivity, SENS) || x.sensitivity === "custom")
    || !isObj(x.thresholds) || ![x.thresholds.info, x.thresholds.review, x.thresholds.high].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1000)
    || !dec(x.tolerance) || (x.quant !== undefined && !isObj(x.quant)) || !isObj(x.privacy) || typeof x.privacy.analytics !== "boolean"
    || !Array.isArray(x.disabledRules) || x.disabledRules.length > RULES.length || !x.disabledRules.every((r) => oneOf(r, RULES))
    || !Array.isArray(x.exceptions) || x.exceptions.length > 1000
    || !x.exceptions.every((e) => isObj(e) && str(e.id) && str(e.vendorId) && oneOf(e.ruleId, RULES)
      && str(e.reason, 1000) && (e.expiresOn === undefined || (str(e.expiresOn, 40) && parseISO(e.expiresOn) !== null))
      && str(e.createdAt, 40) && parseISO(e.createdAt) !== null)
    || !isObj(x.defaults) || !oneOf(x.defaults.dateFormat, DATE_FORMATS) || !str(x.defaults.timezone, 100) || !x.defaults.timezone.trim()
    || !Number.isInteger(x.defaults.paymentTermsDays) || (x.defaults.paymentTermsDays as number) < 0 || (x.defaults.paymentTermsDays as number) > 3650
    || !isObj(x.reminders) || typeof x.reminders.overdueReview !== "boolean" || typeof x.reminders.upcomingDue !== "boolean"
    || typeof x.reminders.vendorReply !== "boolean" || typeof x.reminders.browser !== "boolean"
    || ![x.reminders.reviewAfterDays, x.reminders.dueWithinDays, x.reminders.replyAfterDays].every((n) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 3650)
    || !isObj(x.setup) || typeof x.setup.defaultsConfirmed !== "boolean" || typeof x.setup.dismissed !== "boolean") return false;
  return true;
}

function list<T extends { id: string }>(x: unknown, ok: (v: unknown) => v is T, max: number): { items: T[]; dropped: number } | null {
  if (!Array.isArray(x)) return null;
  const seen = new Set<string>();
  const items: T[] = [];
  for (const v of x) {
    if (!ok(v) || seen.has(v.id) || items.length >= max) continue; // invalid, repeated id or over the cap: skipped and counted
    seen.add(v.id);
    items.push(v);
  }
  return { items, dropped: x.length - items.length };
}

/** A profile picture is either a small image data URL or a plain https address. Anything else is dropped. */
export const validPicture = (v: string) => (v.length <= 400_000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) || (v.length <= 2000 && /^https:\/\/lh3\.googleusercontent\.com\/[^\s"'<>]*$/i.test(v));

export function parseStoredState(raw: string): { state: AppState; dropped: number } | null {
  let x: unknown;
  if (!within("bytes", raw.length).ok || !bracketDepth(raw).ok) return null; // a hostile backup is refused before it is parsed
  try { x = safeJsonParse(raw); } catch { return null; }
  if (!isObj(x) || x.version !== 1) return null;
  const inv = list(x.invoices, invoice, MAX_RECORDS.invoices), ven = list(x.vendors, vendor, MAX_RECORDS.vendors), rt = list(x.contractRates, rate, MAX_RECORDS.contractRates), rec = list(x.recovery, recovery, MAX_RECORDS.recovery);
  if (!inv || !ven || !rt || !rec) return null;

  const seed = createSeedState();
  const latestCurrency = new Map<string, Invoice>();
  for (const i of inv.items) {
    const old = latestCurrency.get(i.vendorId);
    if (!old || (parseISO(i.date) ?? 0) > (parseISO(old.date) ?? 0) || (i.date === old.date && i.createdAt > old.createdAt)) latestCurrency.set(i.vendorId, i);
  }
  const fallbackCurrency = isObj(x.settings) && isCurrency(x.settings.currency) ? x.settings.currency : seed.settings.currency;
  const vendorItems = ven.items.map((v) => cleanVendorNiche(v.expectedAmount && !v.expectedCurrency
    ? { ...v, expectedCurrency: latestCurrency.get(v.id)?.currency ?? fallbackCurrency }
    : v));
  // An invoice whose vendor record is missing (dropped as invalid, or lost from a hand-edited backup) would still count in
  // totals but vanish from every vendor screen. Rebuild a plain vendor from the invoice so nothing is silently hidden.
  const knownVendors = new Set(vendorItems.map((v) => v.id));
  for (const i of inv.items) {
    if (knownVendors.has(i.vendorId) || vendorItems.length >= MAX_RECORDS.vendors) continue;
    knownVendors.add(i.vendorId);
    vendorItems.push({ id: i.vendorId, name: i.vendorName, category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true } });
  }
  const decisions: Record<string, FindingDecision> = {};
  let dropped = inv.dropped + ven.dropped + rt.dropped + rec.dropped;
  const recoveryByFinding = new Map<string, RecoveryRecord>();
  const unlinkedRecovery: RecoveryRecord[] = [];
  for (const item of rec.items) {
    if (!item.findingId) { unlinkedRecovery.push(item); continue; }
    const existing = recoveryByFinding.get(item.findingId);
    if (!existing || item.updatedAt > existing.updatedAt) recoveryByFinding.set(item.findingId, item);
    if (existing) dropped++;
  }
  // Credit tracking is optional (older saves have none). Keep only records for credit notes that exist, one per credit note.
  const creditIds = new Set(inv.items.filter((i) => i.isCredit).map((i) => i.id));
  const billIds = new Set(inv.items.filter((i) => !i.isCredit).map((i) => i.id));
  const rawCredits = Array.isArray(x.credits) ? x.credits : [];
  const cr = list(rawCredits, creditRecord, MAX_RECORDS.invoices);
  const seenCredit = new Set<string>();
  const creditItems: CreditRecord[] = [];
  for (const c of cr?.items ?? []) {
    if (!creditIds.has(c.creditId) || seenCredit.has(c.creditId)) { dropped++; continue; }
    seenCredit.add(c.creditId);
    creditItems.push(c.relatedInvoiceId && !billIds.has(c.relatedInvoiceId) ? { ...c, relatedInvoiceId: undefined } : c);
  }
  dropped += cr?.dropped ?? 0;
  const recoveryItems = [...unlinkedRecovery, ...recoveryByFinding.values()].map(cleanRecoveryExtras);
  if (isObj(x.decisions)) {
    for (const [k, v] of Object.entries(x.decisions)) { if (k !== "__proto__" && k.length <= 600 && oneOf(v, DECISIONS)) decisions[k] = v; else dropped++; }
  }
  const decisionReasons: Record<string, string> = {};
  if (isObj(x.decisionReasons)) {
    for (const [k, v] of Object.entries(x.decisionReasons)) { if (k !== "__proto__" && k in decisions && typeof v === "string" && v.length > 0 && v.length <= 500) decisionReasons[k] = v; else dropped++; }
  }
  // Medical-bill tracking is optional (older saves have none). Keep only entries for bills that exist, with every field checked.
  const medicalBills: Record<string, MedicalBill> = {};
  if (isObj(x.medicalBills)) {
    const ids = new Set(inv.items.map((i) => i.id));
    for (const [k, v] of Object.entries(x.medicalBills)) {
      if (!ids.has(k)) continue; // its bill was deleted: nothing to keep, and not an error
      const ok = k !== "__proto__" && isObj(v)
        && [v.statementCheckedOn, v.itemisedReceivedOn, v.statementDate, v.payAnywayOn].every((d) => d === undefined || (str(d, 12) && parseISO(d) !== null))
        && (v.patientResponsibility === undefined || (str(v.patientResponsibility, 24) && isValidDecimal(v.patientResponsibility) && !v.patientResponsibility.startsWith("-")))
        && (v.itemisedNotReceived === undefined || typeof v.itemisedNotReceived === "boolean")
        && (v.forPerson === undefined || str(v.forPerson, 60)) && (v.visit === undefined || str(v.visit, 80))
        && (v.eobLines === undefined || (Array.isArray(v.eobLines) && v.eobLines.length <= 60 && v.eobLines.every((l: unknown) => isObj(l) && recordId(l.id) && str(l.label, 120) && (l.code === undefined || (str(l.code, 8) && /^[A-Za-z0-9]{3,8}$/.test(l.code))) && str(l.patientOwes, 24) && isValidDecimal(l.patientOwes) && !l.patientOwes.startsWith("-") && (l.allowed === undefined || (str(l.allowed, 24) && isValidDecimal(l.allowed) && !l.allowed.startsWith("-"))))))
        && (v.requests === undefined || (Array.isArray(v.requests) && v.requests.length <= 50 && v.requests.every((r: unknown) => isObj(r) && recordId(r.id) && oneOf(r.kind, ["itemised", "hold"] as const) && [r.sentOn, r.replyBy].every((d) => str(d, 12) && parseISO(d) !== null) && (r.repliedOn === undefined || (str(r.repliedOn, 12) && parseISO(r.repliedOn) !== null)))))
        && Array.isArray(v.deadlines) && v.deadlines.length <= 50
        && v.deadlines.every((d: unknown) => isObj(d) && recordId(d.id) && str(d.date, 12) && parseISO(d.date) !== null && str(d.label, 120) && str(d.source, 200) && str(d.addedOn, 12) && parseISO(d.addedOn) !== null);
      if (ok) medicalBills[k] = v as unknown as MedicalBill; else dropped++;
    }
  }
  const plan = isObj(x.medicalPlan) && Number.isInteger(x.medicalPlan.year) && (x.medicalPlan.year as number) >= 2000 && (x.medicalPlan.year as number) <= 2100 && isCurrency(x.medicalPlan.currency)
    && ["deductible", "deductibleMet", "outOfPocketMax", "outOfPocketMet"].every((k) => (x.medicalPlan as Record<string, unknown>)[k] === undefined || dec((x.medicalPlan as Record<string, unknown>)[k]))
    && (x.medicalPlan.asOf === undefined || (str(x.medicalPlan.asOf, 12) && parseISO(x.medicalPlan.asOf) !== null)) ? (x.medicalPlan as unknown as MedicalPlan) : undefined;
  if (x.medicalPlan !== undefined && !plan) dropped++;
  const medicalVisits: Record<string, MedicalVisitStatement> = {};
  if (isObj(x.medicalVisits)) {
    for (const [k, v] of Object.entries(x.medicalVisits)) {
      if (k !== "__proto__" && k.length <= 80 && isObj(v) && str(v.label, 80) && (v.patientResponsibility === undefined || dec(v.patientResponsibility)) && (v.statementDate === undefined || (str(v.statementDate, 12) && parseISO(v.statementDate) !== null))) medicalVisits[k] = v as unknown as MedicalVisitStatement; else dropped++;
    }
  }
  const user = isObj(x.user) && str(x.user.id) && str(x.user.name, 200) && str(x.user.email, 320) && str(x.user.company, 200)
    ? { id: x.user.id, name: x.user.name, email: x.user.email, company: x.user.company, ...(typeof x.user.picture === "string" && validPicture(x.user.picture) ? { picture: x.user.picture } : {}) } : seed.user;
  // Settings saved by older versions lack the newer fields; fill them from defaults before validating.
  if (isObj(x.settings)) { const { notifications: _old, ...rest } = x.settings; void _old; x.settings = { ...seed.settings, ...rest, reminders: { ...seed.settings.reminders, ...(isObj(rest.reminders) ? rest.reminders : {}) } }; }
  if (isObj(x.settings)) {
    const intake = cleanIntake(x.settings.intake);
    if (intake) x.settings.intake = intake; else delete x.settings.intake;
    if (!oneOf(x.settings.details, DETAIL_LEVELS)) delete x.settings.details;
  }
  const s = settings(x.settings)
    ? { ...x.settings, privacy: { keepUploadedFiles: false as const, analytics: x.settings.privacy.analytics }, ...(x.settings.redactTerms === undefined ? {} : { redactTerms: cleanTerms(x.settings.redactTerms) }) } : seed.settings;
  if (!settings(x.settings)) dropped++;

  // Snoozes are optional. A key for a deleted bill or case is simply forgotten.
  const snoozes: Record<string, string> = {};
  if (isObj(x.snoozes)) {
    const live = new Set([...inv.items.map((i) => `inv:${i.id}`), ...recoveryItems.map((c) => `case:${c.id}`)]);
    for (const [k, v] of Object.entries(x.snoozes)) { if (SNOOZE_KEY.test(k) && live.has(k) && isoDate(v) && v.length === 10) snoozes[k] = v; else if (!SNOOZE_KEY.test(k) || !isoDate(v)) dropped++; }
  }

  // The review queue and the insurance cap are optional; entries for deleted bills are forgotten.
  const triage: NonNullable<AppState["triage"]> = {};
  if (isObj(x.triage)) {
    for (const [k, t] of Object.entries(x.triage)) {
      if (!recordId(k) || !isObj(t) || !oneOf(t.status, ["approved", "snoozed"] as const) || !(t.until === undefined || (isoDate(t.until)))) dropped++;
      else if (inv.items.some((i) => i.id === k)) triage[k] = { status: t.status, ...(t.until ? { until: t.until as string } : {}) };
    }
  }
  const cap = x.plan;
  const outOfPocket = isObj(cap) && isCurrency(cap.currency) && dec(cap.cap) && isoDate(cap.yearStart) && Array.isArray(cap.vendorIds) && cap.vendorIds.length <= 100 && cap.vendorIds.every(recordId)
    ? (cap as unknown as NonNullable<AppState["plan"]>) : undefined;
  if (cap !== undefined && !outOfPocket) dropped++;

  const apClean = cleanAp(x.ap);
  dropped += apClean.dropped;
  const retainerClean = cleanRetainers(x.retainers, new Set(vendorItems.map((v) => v.id)));
  const activityClean = cleanActivity(x.activity);
  dropped += retainerClean.dropped + activityClean.dropped;
  const guardClean = cleanGuard(x.guard, new Set(vendorItems.map((v) => v.id)));
  dropped += guardClean.dropped;
  const forensicClean = cleanForensic(x.forensic, new Set(vendorItems.map((v) => v.id)));
  dropped += forensicClean.dropped;
  return { state: { ...(apClean.ap ? { ap: apClean.ap } : {}), ...(retainerClean.retainers ? { retainers: retainerClean.retainers } : {}), ...(activityClean.activity ? { activity: activityClean.activity } : {}), ...(guardClean.guard ? { guard: guardClean.guard } : {}), ...(forensicClean.forensic ? { forensic: forensicClean.forensic } : {}), ...(Object.keys(triage).length ? { triage } : {}), ...(outOfPocket ? { plan: outOfPocket } : {}), version: 1, user, vendors: vendorItems, invoices: inv.items.map(cleanInvoiceExtras), contractRates: rt.items, recovery: recoveryItems, credits: creditItems, decisions, ...(Object.keys(decisionReasons).length ? { decisionReasons } : {}), ...(Object.keys(medicalBills).length ? { medicalBills } : {}), ...(plan ? { medicalPlan: plan } : {}), ...(Object.keys(medicalVisits).length ? { medicalVisits } : {}), ...(Object.keys(snoozes).length ? { snoozes } : {}), settings: s }, dropped };
}

export const LIMITS = { MAX_LINES, MAX_INT_DIGITS };
