/**
 * Reads the payment instructions on a bill beyond the IBAN: SWIFT/BIC, a plain account with its sort code or routing number, the
 * vendor's tax ID and where remittance advice goes. Pure text reading: nothing is looked up or fetched. A value only counts when its own
 * label sits next to it, so an ordinary word or number is never mistaken for an account.
 */
import { normalizeVatId } from "../audit/vatAuditor";
import type { PayDetails } from "../types";

const clip = (t: string) => t.normalize("NFKC").replace(/[­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, "").slice(0, 100_000);
const SWIFT = /\b(?:swift|bic)(?:\s*\/\s*(?:swift|bic))?(?:\s*(?:code|address|no\.?|number))?\s*[:#=\-]?\s*([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/i;
const SORT = /\b(?:sort\s*code|routing(?:\s*(?:no\.?|number))?|aba|bsb|clearing(?:\s*number)?|bankleitzahl|blz)\s*[:#=\-]?\s*(\d{2}[- ]?\d{2}[- ]?\d{2,5}|\d{9})\b/i;
const ACCT = /\b(?:(?:bank\s+)?account(?:\s*(?:number|no\.?|nr\.?|#))?|acct(?:\s*no\.?)?|rekening(?:nummer)?|konto(?:nummer)?)\s*[:#=\-]?\s*(\d[\d \-]{4,22}\d)\b/i;
const VAT = /\b(?:vat|btw|tax|ust|tva|gst|abn)(?:[- ]?(?:id|reg(?:istration)?|number|no\.?|nr\.?|nummer))*\s*[:#=\-]?\s*([A-Z]{2}[ .\-]?[A-Z0-9][A-Z0-9 .\-]{6,15}[A-Z0-9])\b/i;
const OTHER_ID = /\b(?:kvk|kamer\s+van\s+koophandel|company\s+(?:no\.?|number|reg(?:istration)?)|ein|siret|abn|crn)\s*[:#=\-]?\s*(\d[\d \-]{6,16}\d)\b/i;
const REMIT = /\b(?:remittance(?:\s+advice)?|send\s+(?:proof|advice)\s+of\s+payment|payment\s+advice)(?:\s+(?:to|email|e-mail))?\s*[:\-]?\s*([A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,120}\.[A-Z]{2,24})\b/i;

/** Only the instruction fields beyond IBAN, payee and method; the caller merges these into the rest of the bill's payment details. */
export function readExtraPayDetails(text: string): Pick<PayDetails, "swift" | "account" | "taxId" | "remitEmail"> {
  const t = clip(text), out: Pick<PayDetails, "swift" | "account" | "taxId" | "remitEmail"> = {};
  // Codes are written in capitals; a word that follows "BIC" in an ordinary sentence is not one.
  const swift = SWIFT.exec(t)?.[1];
  if (swift && swift === swift.toUpperCase()) out.swift = swift;
  const sort = SORT.exec(t)?.[1]?.replace(/\D/g, "");
  const acct = ACCT.exec(t)?.[1]?.replace(/\D/g, "");
  if (acct && acct.length >= 6 && acct.length <= 20) out.account = `${sort ?? ""}|${acct}`;
  const vat = VAT.exec(t)?.[1];
  const vatId = vat && vat === vat.toUpperCase() ? normalizeVatId(vat) : undefined;
  const id = vatId && (vatId.match(/\d/g)?.length ?? 0) >= 6 ? vatId : OTHER_ID.exec(t)?.[1]?.replace(/\D/g, "");
  if (id && id.length >= 8 && id.length <= 20) out.taxId = id;
  const mail = REMIT.exec(t)?.[1];
  if (mail) out.remitEmail = mail.toLowerCase();
  return out;
}

export const normSwift = (s: string) => s.replace(/\s+/g, "").toUpperCase();
/** The same BIC with and without its optional 3-character branch code ("DEUTDEFF" = "DEUTDEFF500") is one bank. */
export const sameSwift = (a: string, b: string) => { const x = normSwift(a), y = normSwift(b); return x === y || (x.length !== y.length && x.slice(0, 8) === y.slice(0, 8) && Math.max(x.length, y.length) === 11 && (x.length === 8 || y.length === 8)); };
/** Account compare: when only one side states a sort code, the account numbers decide. */
export function sameAccount(a: string, b: string): boolean {
  const [sa = "", na = ""] = a.split("|"), [sb = "", nb = ""] = b.split("|");
  return na === nb && (!sa || !sb || sa === sb);
}
export const maskAccount = (a: string) => { const n = a.split("|")[1] ?? a; return `…${n.slice(-4)}`; };
export const maskSwift = (s: string) => `${s.slice(0, 4)}…${s.slice(-2)}`;
