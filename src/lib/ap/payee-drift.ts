import { extractIbans } from "../audit/payment-guard";
import { normalizeVendor } from "../audit/normalize";
import { maskAccount, maskSwift, readExtraPayDetails, sameAccount, sameSwift, normSwift } from "../pro/payee-fingerprint";
import { hasMixedScriptHomograph, ibanChangedVsHistory, isValidIban, normalizeIban } from "../iban-guard";
import type { ApState, Invoice, ISODate, PayDetails, PayeeBaseline, PayMethod, Vendor } from "../types";

const PAYEE = /\b(?:make\s+payable\s+to|payable\s+to|pay\s+to|beneficiary|payee|begunstigde|ten\s+name\s+van|t\.n\.v\.?)\s*[:\-]?\s*([^\n|;,]{2,80})/i;
const ENDING = /\b(?:account|acct|rekening|konto)\s*(?:number|no\.?|nr\.?)?\s*(?:ending(?:\s+in)?|ends\s+with|\*+|…|x+)\s*(\d{3,6})\b/i;
const METHODS: [RegExp, PayMethod][] = [
  [/\b(?:direct\s+debit|sepa\s+dd|incasso|lastschrift|automatische\s+incasso)\b/i, "direct_debit"],
  [/\b(?:credit\s+card|debit\s+card|card\s+payment|creditcard|pay\s+by\s+card)\b/i, "card"],
  [/\b(?:cheque|check\s+payable|pay\s+by\s+check)\b/i, "cheque"],
  [/\b(?:mobile\s+(?:wallet|money|banking\s+app)|e-?wallet|kbz\s*pay|wave\s*(?:pay|money)|cb\s*pay|aya\s*pay|uab\s*pay|mpt\s*money|gcash|maya|promptpay|paynow|upi|alipay|wechat\s*pay|mmqr)\b/i, "mobile_wallet"],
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
  const extra = readExtraPayDetails(t);
  const swift = typed.swift ? normSwift(typed.swift) : extra.swift;
  const account = typed.account ?? extra.account;
  const taxId = typed.taxId ?? extra.taxId;
  const remitEmail = (typed.remitEmail ?? extra.remitEmail)?.toLowerCase();
  if (swift) out.swift = swift;
  if (account) out.account = account;
  if (taxId) out.taxId = taxId;
  if (remitEmail) out.remitEmail = remitEmail;
  return out;
}

export type DriftField = "iban" | "accountSuffix" | "method" | "payee" | "swift" | "account" | "taxId" | "remitEmail";
export interface DriftDiff { field: DriftField; expected: string; actual: string; severity: "high" | "medium"; note: string; /** The two numbers in full, for the screen only: a masked pair can hide the characters that differ. */ full?: { expected: string; actual: string } }
export type DriftStatus = "match" | "no_baseline" | "nothing_to_compare" | "drift";
export interface DriftResult {
  invoiceId: string;
  status: DriftStatus;
  diffs: DriftDiff[];
  /** True when the bill must not be paid until the person has checked the new details with the vendor. */
  hold: boolean;
  headline: string;
  actual: PayDetails;
  /** The comparison was made with how the vendor's earlier paid bills looked, because no details were confirmed by hand. */
  implied?: boolean;
  /** Fingerprint of the details found, so a check is remembered only for these exact details. */
  sig: string;
}

export const detailsSig = (d: PayDetails): string => {
  const base = [d.iban ?? "", d.accountSuffix ?? "", d.method ?? "", normalizeVendor(d.payee ?? "")];
  // The newer fields are appended only when present, so a clearance saved before they existed still matches the same bill.
  return (d.swift || d.account || d.taxId || d.remitEmail ? [...base, d.swift ?? "", d.account ?? "", d.taxId ?? "", d.remitEmail ?? ""] : base).join("|");
};
const mask = (iban: string) => `${iban.slice(0, 4)}…${iban.slice(-4)}`;
const METHOD_LABEL: Record<PayMethod, string> = { bank_transfer: "bank transfer", direct_debit: "direct debit", card: "card", cheque: "cheque", mobile_wallet: "mobile wallet", other: "other" };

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
      if (c.changed) diffs.push({ field: "iban", full: { expected: normalizeIban(baseline.iban), actual: normalizeIban(actual.iban) }, expected: mask(normalizeIban(baseline.iban)), actual: mask(normalizeIban(actual.iban)), severity: "high", note: c.lookAlike ? `Differs in ${c.diffPositions.length} character${c.diffPositions.length === 1 ? "" : "s"}: a likely look-alike swap.` : "A different account from the one you confirmed." });
    } else if (baseline.accountSuffix && actual.accountSuffix && !sameEnding(baseline.accountSuffix, actual.accountSuffix)) {
      diffs.push({ field: "accountSuffix", expected: `…${baseline.accountSuffix}`, actual: `…${actual.accountSuffix}`, severity: "high", note: "The account ending changed." });
    }
    if (baseline.swift && actual.swift && !sameSwift(baseline.swift, actual.swift)) diffs.push({ field: "swift", full: { expected: baseline.swift, actual: actual.swift }, expected: maskSwift(baseline.swift), actual: maskSwift(actual.swift), severity: "high", note: "The bank (SWIFT/BIC) changed: the money would go through a different bank." });
    if (baseline.account && actual.account && !sameAccount(baseline.account, actual.account)) diffs.push({ field: "account", full: { expected: baseline.account.replace("|", " ").trim(), actual: actual.account.replace("|", " ").trim() }, expected: maskAccount(baseline.account), actual: maskAccount(actual.account), severity: "high", note: "A different account number (or sort code) from the one you confirmed." });
    if (baseline.taxId && actual.taxId && baseline.taxId !== actual.taxId) diffs.push({ field: "taxId", expected: `…${baseline.taxId.slice(-6)}`, actual: `…${actual.taxId.slice(-6)}`, severity: "high", note: "The vendor's tax or company number changed: a different legal entity, or a forged bill." });
    if (baseline.remitEmail && actual.remitEmail && baseline.remitEmail !== actual.remitEmail) diffs.push({ field: "remitEmail", expected: baseline.remitEmail, actual: actual.remitEmail, severity: "high", note: "Remittance advice is now asked for at a different address." });
    if (baseline.method && actual.method && baseline.method !== actual.method) diffs.push({ field: "method", expected: METHOD_LABEL[baseline.method], actual: METHOD_LABEL[actual.method], severity: "medium", note: "The vendor now asks to be paid another way." });
    if (baseline.payee && actual.payee && normalizeVendor(baseline.payee) !== normalizeVendor(actual.payee)) diffs.push({ field: "payee", expected: baseline.payee, actual: actual.payee, severity: "high", note: "The payee is a different legal entity." });
  } else if (actual.payee && normalizeVendor(actual.payee) !== normalizeVendor(vendorName) && !normalizeVendor(actual.payee).includes(normalizeVendor(vendorName)) && !normalizeVendor(vendorName).includes(normalizeVendor(actual.payee))) {
    diffs.push({ field: "payee", expected: vendorName, actual: actual.payee, severity: "medium", note: "The payee does not match the vendor name. Confirm it is the same company." });
  }

  const dedup = diffs.filter((d, i) => diffs.findIndex((x) => x.field === d.field && x.actual === d.actual && x.expected === d.expected) === i); // an invalid number that also changed keeps both warnings
  if (dedup.length) {
    const high = dedup.some((d) => d.severity === "high");
    return { ...base, status: "drift", diffs: dedup, hold: true, headline: `${high ? "Do not pay yet" : "Check before paying"}: ${dedup.map((d) => ({ iban: "account", accountSuffix: "account", account: "account", swift: "bank", taxId: "tax number", remitEmail: "remittance address", method: "payment method", payee: "payee" })[d.field]).filter((x, i, a) => a.indexOf(x) === i).join(" and ")} ${dedup.length === 1 ? "differs" : "differ"} from what you confirmed.` };
  }
  if (!baseline) return { ...base, status: "no_baseline", diffs: [], hold: false, headline: "No confirmed payment details for this vendor yet." };
  if (!actual.iban && !actual.accountSuffix && !actual.method && !actual.payee && !actual.swift && !actual.account && !actual.taxId && !actual.remitEmail) return { ...base, status: "nothing_to_compare", diffs: [], hold: false, headline: "This bill shows no payment details to compare." };
  return { ...base, status: "match", diffs: [], hold: false, headline: "Payment details match the confirmed ones." };
}

/** A hold the person has already cleared for exactly these details. */
export const isVerified = (ap: ApState | undefined, r: DriftResult): boolean => ap?.verified?.[r.invoiceId]?.sig === r.sig;

/** The drift result of every unpaid bill, with the person's own clearances applied. Holds exist only where a baseline exists or the payee/IBAN is itself suspect. */
/**
 * What the vendor's earlier PAID bills agree on, for vendors whose details were never confirmed by hand. A bill that has been paid is the
 * best evidence the details were right. Needs at least one paid bill with bank details; the bill being checked is never part of it.
 */
export function impliedBaseline(invoices: Invoice[], vendorId: string, exceptId: string): PayeeBaseline | null {
  const others = invoices.filter((i) => i.id !== exceptId);
  const best = suggestBaseline(others, vendorId, "1970-01-01");
  if (!best) return null;
  const latest = others.filter((i) => i.vendorId === vendorId && i.paymentStatus === "paid" && !i.isCredit).map((i) => i.date).sort().at(-1);
  return { ...best, confirmedOn: latest ?? best.confirmedOn };
}

/** `only` limits which bills are scored (a month, say); every bill in `invoices` still counts as history for the implied baseline. */
export function driftScan(invoices: Invoice[], vendors: Vendor[], ap: ApState | undefined, only?: (i: Invoice) => boolean): Record<string, DriftResult & { cleared: boolean }> {
  const byVendor = new Map(vendors.map((v) => [v.id, v]));
  const out: Record<string, DriftResult & { cleared: boolean }> = {};
  for (const inv of invoices) {
    if (inv.isCredit || inv.paymentStatus === "paid" || (only && !only(inv))) continue;
    const confirmed = ap?.payeeBaselines?.[inv.vendorId];
    const base = confirmed ?? impliedBaseline(invoices, inv.vendorId, inv.id) ?? undefined;
    const r0 = checkPayeeDrift(inv, base, byVendor.get(inv.vendorId)?.name ?? inv.vendorName);
    const r: DriftResult = !confirmed && base ? { ...r0, implied: true, ...(r0.status === "drift" ? { headline: r0.headline.replace("from what you confirmed", "from the bills you paid before") } : r0.status === "match" ? { headline: "Payment details match the bills you paid before." } : {}) } : r0;
    out[inv.id] = { ...r, cleared: r.hold && isVerified(ap, r) };
  }
  return out;
}

/** True when this bill has a payment-detail problem the person has not cleared. */
export const isDriftHeld = (r: (DriftResult & { cleared: boolean }) | undefined): boolean => !!r && r.hold && !r.cleared;

export function baselineFromInvoice(inv: Invoice, on: ISODate): PayeeBaseline | null {
  const d = readPayDetails(inv);
  if (!d.iban && !d.accountSuffix && !d.method && !d.payee && !d.swift && !d.account && !d.taxId && !d.remitEmail) return null;
  return { ...d, confirmedOn: on };
}

/** Proposes a baseline from the vendor's paid bills: the most common payment signature, the latest on a tie. */
export function suggestBaseline(invoices: Invoice[], vendorId: string, on: ISODate): PayeeBaseline | null {
  const paid = invoices.filter((i) => i.vendorId === vendorId && !i.isCredit && i.paymentStatus === "paid").sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const groups = new Map<string, { n: number; inv: Invoice }>();
  for (const i of paid) {
    const d = readPayDetails(i);
    if (!d.iban && !d.accountSuffix && !d.account) continue;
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
  if (d.reference?.trim()) out.reference = d.reference.trim().replace(/[^A-Za-z0-9 +*\/.\-]/g, "").slice(0, 60);
  if (d.swift?.trim()) out.swift = normSwift(d.swift).slice(0, 11);
  const acct = d.account?.split("|").map((x) => x.replace(/\D/g, "")); if (acct?.[acct.length - 1]) out.account = acct.length > 1 ? `${acct[0]}|${acct[1]}` : `|${acct[0]}`;
  if (d.taxId?.trim()) out.taxId = d.taxId.replace(/[\s.\-]/g, "").toUpperCase().slice(0, 20);
  if (d.remitEmail?.trim()) out.remitEmail = d.remitEmail.trim().toLowerCase().slice(0, 190);
  return Object.keys(out).length ? out : null;
}
