/**
 * Vendor master and remittance mutation alerts. Builds on `checkPayeeDrift` (changes against the confirmed or implied baseline) and adds
 * what it does not look at: every earlier bill from the vendor (not only paid ones), an account already used by a different vendor,
 * a tax ID shaped wrongly for its country, and urgency or secrecy wording on the bill. Pure text and set comparison: nothing is
 * fetched, nothing is looked up, no amounts are touched.
 */
import { EU, normalizeVatId, vatIdCountry } from "../audit/vatAuditor";
import { normalizeVendor } from "../audit/normalize";
import { normalizeIban } from "../iban-guard";
import { sameAccount, sameSwift } from "../pro/payee-fingerprint";
import { checkPayeeDrift, impliedBaseline, isVerified, readPayDetails, type DriftField, type DriftResult } from "./payee-drift";
import type { ApState, Invoice, PayDetails, Vendor } from "../types";

export type AlertCode =
  | "iban_changed" | "bank_changed" | "account_changed" | "remit_changed" | "method_changed" | "payee_changed" | "tax_id_changed" | "iban_invalid" | "payee_lookalike"
  | "not_in_history" | "used_by_other_vendor" | "tax_id_format"
  | "bank_change_notice" | "urgency" | "secrecy" | "pressure";
export type AlertSeverity = "high" | "medium" | "low";
export interface RemittanceAlert { code: AlertCode; severity: AlertSeverity; field?: DriftField; message: string }

/** Wording that tries to rush or silence the person paying. Each is a cue to check by phone, never proof of fraud. */
export const CUES: { code: Extract<AlertCode, "bank_change_notice" | "urgency" | "secrecy" | "pressure">; severity: AlertSeverity; rx: RegExp; message: string }[] = [
  { code: "bank_change_notice", severity: "high", message: "The bill says the bank details have changed.",
    rx: /\b(?:(?:our|new|updated?|revised|changed?)\s+(?:bank(?:ing)?|account|payment|remittance)\s+(?:details?|account|info(?:rmation)?|instructions?)|bank\s+details?\s+(?:have|has)\s+(?:been\s+)?(?:changed|updated)|(?:changed|updated)\s+(?:our\s+)?bank|nieuw\s+rekeningnummer|gewijzigd\w*\s+(?:bank|rekening)|neue\s+bankverbindung)\b/i },
  { code: "urgency", severity: "medium", message: "The bill asks for payment in a rush.",
    rx: /\b(?:pay(?:ment)?\s+(?:immediately|today|asap|right\s+away|now)|urgent(?:ly)?|within\s+(?:24|48)\s*(?:hours|hrs?|h)|same[- ]day\s+payment|final\s+(?:notice|demand)|spoed|dringend|sofort)\b/i },
  { code: "secrecy", severity: "high", message: "The bill asks you not to call or discuss it.",
    rx: /\b(?:do\s+not\s+(?:call|phone|contact|discuss)|don'?t\s+(?:call|phone)|keep\s+(?:this\s+)?(?:private|secret)|strictly\s+confidential)\b/i },
  { code: "pressure", severity: "low", message: "The bill threatens a penalty or a stop of service.",
    rx: /\b(?:legal\s+action|suspend(?:ed)?\s+(?:your\s+)?(?:service|account)|bailiff|deurwaarder)\b/i },
];

/** Every piece of free text on a bill that a fraudster could use to add a cue. */
export const billText = (inv: Invoice): string => [inv.number, ...inv.lineItems.map((l) => l.description), ...(inv.readNotes ?? []), inv.paymentTerms ?? "", inv.payDetails?.payee ?? ""].join(" \n ").normalize("NFKC").slice(0, 100_000);

/** The cues found in some text, once each, in a fixed order. */
export function wordingCues(text: string): RemittanceAlert[] {
  return CUES.filter((c) => c.rx.test(text)).map((c) => ({ code: c.code, severity: c.severity, message: c.message }));
}

const DRIFT_CODE: Record<DriftField, AlertCode> = { iban: "iban_changed", accountSuffix: "iban_changed", swift: "bank_changed", account: "account_changed", remitEmail: "remit_changed", method: "method_changed", payee: "payee_changed", taxId: "tax_id_changed" };
/** Fields that move money to a different place. A change in any of these together with a cue is the classic fake-bank-change bill. */
const MONEY_FIELDS: ReadonlySet<DriftField> = new Set(["iban", "accountSuffix", "swift", "account", "remitEmail"]);

/** What each earlier bill from the vendor (any status, not voided, not this bill) showed. */
const history = (invoices: Invoice[], vendorId: string, exceptId: string): PayDetails[] =>
  invoices.filter((i) => i.id !== exceptId && i.vendorId === vendorId && !i.voided).map(readPayDetails);

export type RemittanceLevel = "clear" | "review" | "critical";
export interface RemittanceReview {
  invoiceId: string;
  alerts: RemittanceAlert[];
  /** "critical": a change to where money goes AND wording that rushes or silences you, or a bank-change notice with no matching earlier details. */
  level: RemittanceLevel;
  /** True when the bill must not be paid until the details were checked with the vendor on a number you already had. */
  hold: boolean;
  /** The person already checked exactly these details with the vendor (see `isVerified`). */
  cleared: boolean;
  headline: string;
  drift: DriftResult;
}

/**
 * Reviews one bill's remittance details against the vendor's history. `invoices` is everything on record (history is read from it);
 * the bill itself never counts as its own history. Deterministic: same inputs, same alerts, same order.
 */
export function remittanceReview(inv: Invoice, invoices: Invoice[], vendors: Vendor[], ap: ApState | undefined): RemittanceReview {
  const confirmed = ap?.payeeBaselines?.[inv.vendorId];
  const base = confirmed ?? impliedBaseline(invoices, inv.vendorId, inv.id) ?? undefined;
  const vendorName = vendors.find((v) => v.id === inv.vendorId)?.name ?? inv.vendorName;
  const drift = checkPayeeDrift(inv, base, vendorName);
  const alerts: RemittanceAlert[] = drift.diffs.map((d) => ({
    code: d.field === "iban" && d.expected === "A valid IBAN" ? "iban_invalid" : d.field === "payee" && d.note.includes("look-alike") ? "payee_lookalike" : DRIFT_CODE[d.field],
    severity: d.severity, field: d.field, message: d.note,
  }));
  const seen = new Set(drift.diffs.map((d) => d.field));
  const cur = drift.actual;
  const past = history(invoices, inv.vendorId, inv.id);

  // A value that no earlier bill from this vendor carried, where earlier bills did carry one. Skipped when drift already flagged the field.
  const novel = (field: DriftField & keyof PayDetails, same: (a: string, b: string) => boolean, label: string) => {
    const now = cur[field] as string | undefined;
    const prior = past.map((p) => p[field] as string | undefined).filter((x): x is string => !!x);
    if (now && prior.length && !seen.has(field) && !prior.some((p) => same(p, now))) {
      alerts.push({ code: "not_in_history", severity: "high", field, message: `This ${label} is not on any earlier bill from this vendor.` });
      seen.add(field);
    }
  };
  novel("iban", (a, b) => normalizeIban(a) === normalizeIban(b), "account");
  novel("swift", sameSwift, "bank (SWIFT/BIC)");
  novel("account", sameAccount, "account number");
  novel("taxId", (a, b) => normalizeVatId(a) === normalizeVatId(b), "tax or company number");
  novel("remitEmail", (a, b) => a.toLowerCase() === b.toLowerCase(), "remittance address");

  // The same account on a different vendor's bill: one account paying two unrelated companies is how a payee is swapped.
  if (cur.iban) {
    const n = normalizeIban(cur.iban);
    const other = invoices.find((i) => i.id !== inv.id && !i.voided && i.vendorId !== inv.vendorId && normalizeVendor(i.vendorName) !== normalizeVendor(inv.vendorName) && readPayDetails(i).iban === n);
    if (other) alerts.push({ code: "used_by_other_vendor", severity: "high", field: "iban", message: `This account is also on a bill from ${other.vendorName}.` });
  }

  // A tax ID with a European prefix that does not have the shape for that country.
  if (cur.taxId) {
    const t = normalizeVatId(cur.taxId), p = t.slice(0, 2);
    if (EU.has(p) && !vatIdCountry(t)) alerts.push({ code: "tax_id_format", severity: "medium", field: "taxId", message: `The tax number ${t.slice(0, 2)}…${t.slice(-3)} is not shaped like a ${p} VAT number.` });
  }

  const cues = wordingCues(billText(inv));
  alerts.push(...cues);

  const movesMoney = alerts.some((a) => a.field && MONEY_FIELDS.has(a.field) && a.severity === "high") || alerts.some((a) => a.code === "iban_invalid");
  const rush = cues.some((c) => c.code === "urgency" || c.code === "secrecy" || c.code === "bank_change_notice");
  const notice = cues.some((c) => c.code === "bank_change_notice");
  const level: RemittanceLevel = (movesMoney && rush) || (notice && !drift.diffs.length && !!past.length) ? "critical" : alerts.length ? "review" : "clear";
  const hold = drift.hold || level === "critical" || notice || alerts.some((a) => a.code === "not_in_history" || a.code === "used_by_other_vendor");
  const cleared = hold && isVerified(ap, drift);
  const headline = level === "clear" ? "No remittance alerts." : `${level === "critical" ? "Do not pay yet" : "Check before paying"}: ${[...new Set(alerts.map((a) => a.message))].slice(0, 3).join(" ")}`;
  return { invoiceId: inv.id, alerts, level, hold, cleared, headline, drift };
}

/** True when this bill has a remittance problem the person has not cleared. */
export const isRemittanceHeld = (r: RemittanceReview | undefined): boolean => !!r && r.hold && !r.cleared;

/** Reviews every unpaid bill. Credit notes and paid bills are skipped, as in `driftScan`. */
export function remittanceScan(invoices: Invoice[], vendors: Vendor[], ap: ApState | undefined, only?: (i: Invoice) => boolean): Record<string, RemittanceReview> {
  const out: Record<string, RemittanceReview> = {};
  for (const inv of invoices) {
    if (inv.isCredit || inv.paymentStatus === "paid" || inv.voided || (only && !only(inv))) continue;
    out[inv.id] = remittanceReview(inv, invoices, vendors, ap);
  }
  return out;
}
