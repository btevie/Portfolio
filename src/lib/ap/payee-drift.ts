import { extractIbans } from "../audit/payment-guard";
import { normalizeVendor } from "../audit/normalize";
import { hasMixedScriptHomograph, ibanChangedVsHistory, isValidIban, normalizeIban } from "../iban-guard";
import type { ApState, Invoice, ISODate, PayDetails, PayeeBaseline, PayMethod, Vendor } from "../types";

const PAYEE = /\b(?:make\s+payable\s+to|payable\s+to|pay\s+to|beneficiary|payee|begunstigde|ten\s+name\s+van|t\.n\.v\.?)\s*[:\-]?\s*([^\n|;,]{2,80})/i;
const ENDING = /\b(?:account|acct|rekening|konto)\s*(?:number|no\.?|nr\.?)?\s*(?:ending(?:\s+in)?|ends\s+with|\*+|…|x+)\s*(\d{3,6})\b/i;
const METHODS: [RegExp, PayMethod][] = [
  [/\b(?:direct\s+debit|sepa\s+dd|incasso|lastschrift|automatische\s+incasso)\b/i, "direct_debit"],
  [/\b(?:credit\s+card|debit\s+card|card\s+payment|creditcard|pay\s+by\s+card)\b/i, "card"],
  [/\b(?:cheque|check\s+payable|pay\s+by\s+check)\b/i, "cheque"],
  [/\b(?:bank\s+transfer|wire\s+transfer|sepa\s+transfer|overschrijving|bankoverschrijving|ueberweisung|überweisung|iban)\b/i, "bank_transfer"],
];

const suffixOf = (iban: string) => normalizeIban(iban).slice(-4);
const text = (inv: Invoice) => [inv.number, ...inv.lineItems.map((l) => l.description)].join(" \n ");

/** Payment instructions on a bill: what the person typed wins, then what the bill's own text says. Only what is there is returned. */
const sameEnding = (a: string, b: string) => { const n = Math.min(a.length, b.length); return a.slice(-n) === b.slice(-n); }; // endings of different lengths are compared where both are known
export function readPayDetails(inv: Invoice): PayDetails {
  const t = text(inv);
  const typed = inv.payDetails ?? {};
  const out: PayDetails = {};
  const iban = typed.iban ? normalizeIban(typed.iban) : extractIbans(inv)[0];
  if (iban) { out.iban = iban; out.accountSuffix = suffixOf(iban); }
  if (typed.accountSuffix) out.accountSuffix = typed.accountSuffix.replace(/\D/g, "").slice(-6) || out.accountSuffix;
  else if (!out.accountSuffix) { const m = ENDING.exec(t); if (m) out.accountSuffix = m[1]; }
  const method = typed.method ?? METHODS.find(([rx]) => rx.test(t))?.[1];
  if (method) out.method = method;
  const payee = typed.payee?.trim() || PAYEE.exec(t)?.[1]?.replace(/\s+(?:by|via|on|using|iban|account|rekening|konto|bank)\b.*$/i, "").replace(/\s+[A-Za-z]{2}\d{2}[A-Za-z0-9 ]{10,}$/, "").trim();
  if (payee) out.payee = payee.slice(0, 80);
  return out;
}

export type DriftField = "iban" | "accountSuffix" | "method" | "payee";
export interface DriftDiff { field: DriftField; expected: string; actual: string; severity: "high" | "medium"; note: string }
export type DriftStatus = "match" | "no_baseline" | "nothing_to_compare" | "drift";
export interface DriftResult {
  invoiceId: string;
  status: DriftStatus;
  diffs: DriftDiff[];
  /** True when the bill must not be paid until the person has checked the new details with the vendor. */
  hold: boolean;
  headline: string;
  actual: PayDetails;
  /** Fingerprint of the details found, so a check is remembered only for these exact details. */
  sig: string;
}

export const detailsSig = (d: PayDetails): string => [d.iban ?? "", d.accountSuffix ?? "", d.method ?? "", normalizeVendor(d.payee ?? "")].join("|");
const mask = (iban: string) => `${iban.slice(0, 4)}…${iban.slice(-4)}`;
const METHOD_LABEL: Record<PayMethod, string> = { bank_transfer: "bank transfer", direct_debit: "direct debit", card: "card", cheque: "cheque", other: "other" };

/** Compares the payment details on a bill with the vendor's confirmed baseline. Pure. Only fields present on both sides are compared, except an invalid IBAN and a look-alike payee name, which are always flagged. */
export function checkPayeeDrift(inv: Invoice, baseline: PayeeBaseline | undefined, vendorName = inv.vendorName): DriftResult {
  const actual = readPayDetails(inv);
  const sig = detailsSig(actual);
  const diffs: DriftDiff[] = [];
  const base = { invoiceId: inv.id, actual, sig };

  if (actual.iban && !isValidIban(actual.iban)) diffs.push({ field: "iban", expected: "A valid IBAN", actual: mask(actual.iban), severity: "high", note: "The account number fails its check digits: a typo or a tampered number." });
  if (actual.payee && hasMixedScriptHomograph(actual.payee)) diffs.push({ field: "payee", expected: baseline?.payee ?? vendorName, actual: actual.payee, severity: "high", note: "The payee name mixes look-alike letters from different alphabets." });

  if (baseline) {
    if (baseline.iban && actual.iban) {
      const c = ibanChangedVsHistory(actual.iban, [baseline.iban]);
      if (c.changed) diffs.push({ field: "iban", expected: mask(normalizeIban(baseline.iban)), actual: mask(normalizeIban(actual.iban)), severity: "high", note: c.lookAlike ? `Differs in ${c.diffPositions.length} character${c.diffPositions.length === 1 ? "" : "s"}: a likely look-alike swap.` : "A different account from the one you confirmed." });
    } else if (baseline.accountSuffix && actual.accountSuffix && !sameEnding(baseline.accountSuffix, actual.accountSuffix)) {
      diffs.push({ field: "accountSuffix", expected: `…${baseline.accountSuffix}`, actual: `…${actual.accountSuffix}`, severity: "high", note: "The account ending changed." });
    }
    if (baseline.method && actual.method && baseline.method !== actual.method) diffs.push({ field: "method", expected: METHOD_LABEL[baseline.method], actual: METHOD_LABEL[actual.method], severity: "medium", note: "The vendor now asks to be paid another way." });
    if (baseline.payee && actual.payee && normalizeVendor(baseline.payee) !== normalizeVendor(actual.payee)) diffs.push({ field: "payee", expected: baseline.payee, actual: actual.payee, severity: "high", note: "The payee is a different legal entity." });
  } else if (actual.payee && normalizeVendor(actual.payee) !== normalizeVendor(vendorName) && !normalizeVendor(actual.payee).includes(normalizeVendor(vendorName)) && !normalizeVendor(vendorName).includes(normalizeVendor(actual.payee))) {
    diffs.push({ field: "payee", expected: vendorName, actual: actual.payee, severity: "medium", note: "The payee does not match the vendor name. Confirm it is the same company." });
  }

  const dedup = diffs.filter((d, i) => diffs.findIndex((x) => x.field === d.field && x.actual === d.actual) === i);
  if (dedup.length) {
    const high = dedup.some((d) => d.severity === "high");
    return { ...base, status: "drift", diffs: dedup, hold: true, headline: `${high ? "Do not pay yet" : "Check before paying"}: ${dedup.map((d) => ({ iban: "account", accountSuffix: "account", method: "payment method", payee: "payee" })[d.field]).filter((x, i, a) => a.indexOf(x) === i).join(" and ")} ${dedup.length === 1 ? "differs" : "differ"} from what you confirmed.` };
  }
  if (!baseline) return { ...base, status: "no_baseline", diffs: [], hold: false, headline: "No confirmed payment details for this vendor yet." };
  if (!actual.iban && !actual.accountSuffix && !actual.method && !actual.payee) return { ...base, status: "nothing_to_compare", diffs: [], hold: false, headline: "This bill shows no payment details to compare." };
  return { ...base, status: "match", diffs: [], hold: false, headline: "Payment details match the confirmed ones." };
}

/** A hold the person has already cleared for exactly these details. */
export const isVerified = (ap: ApState | undefined, r: DriftResult): boolean => ap?.verified?.[r.invoiceId]?.sig === r.sig;

/** The drift result of every unpaid bill, with the person's own clearances applied. Holds exist only where a baseline exists or the payee/IBAN is itself suspect. */
export function driftScan(invoices: Invoice[], vendors: Vendor[], ap: ApState | undefined): Record<string, DriftResult & { cleared: boolean }> {
  const byVendor = new Map(vendors.map((v) => [v.id, v]));
  const out: Record<string, DriftResult & { cleared: boolean }> = {};
  for (const inv of invoices) {
    if (inv.isCredit || inv.paymentStatus === "paid") continue;
    const r = checkPayeeDrift(inv, ap?.payeeBaselines?.[inv.vendorId], byVendor.get(inv.vendorId)?.name ?? inv.vendorName);
    out[inv.id] = { ...r, cleared: r.hold && isVerified(ap, r) };
  }
  return out;
}

/** True when this bill has a payment-detail problem the person has not cleared. */
export const isDriftHeld = (r: (DriftResult & { cleared: boolean }) | undefined): boolean => !!r && r.hold && !r.cleared;

export function baselineFromInvoice(inv: Invoice, on: ISODate): PayeeBaseline | null {
  const d = readPayDetails(inv);
  if (!d.iban && !d.accountSuffix && !d.method && !d.payee) return null;
  return { ...d, confirmedOn: on };
}

/** Proposes a baseline from the vendor's paid bills: the most common payment signature, the latest on a tie. */
export function suggestBaseline(invoices: Invoice[], vendorId: string, on: ISODate): PayeeBaseline | null {
  const paid = invoices.filter((i) => i.vendorId === vendorId && !i.isCredit && i.paymentStatus === "paid").sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const groups = new Map<string, { n: number; inv: Invoice }>();
  for (const i of paid) {
    const d = readPayDetails(i);
    if (!d.iban && !d.accountSuffix) continue;
    const k = detailsSig(d), g = groups.get(k);
    if (g) g.n++; else groups.set(k, { n: 1, inv: i });
  }
  const best = [...groups.values()].sort((a, b) => b.n - a.n)[0];
  return best ? baselineFromInvoice(best.inv, on) : null;
}

/** Cleans what a person typed: IBAN normalised, account ending digits only, payee trimmed. Null when nothing usable is left. */
export function cleanPayDetails(d: PayDetails): PayDetails | null {
  const out: PayDetails = {};
  if (d.iban?.trim()) { out.iban = normalizeIban(d.iban).slice(0, 34); out.accountSuffix = suffixOf(out.iban); }
  else if (d.accountSuffix?.replace(/\D/g, "")) out.accountSuffix = d.accountSuffix.replace(/\D/g, "").slice(-6);
  if (d.method) out.method = d.method;
  if (d.payee?.trim()) out.payee = d.payee.trim().slice(0, 80);
  return Object.keys(out).length ? out : null;
}
