// The SEPA "scan to pay" text (EPC069-12), adapted from derhuerst/sepa-payment-qr-code, index.js (ISC, see THIRD_PARTY_NOTICES.md).
import { isValidIban, normalizeIban } from "./iban-guard";
import { validRf } from "./payment-refs";

/** Plain Latin letters only, so every bank app reads the same name and message. */
const plain = (s: string, max: number) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 .,'+()\/?:&-]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();

/** Null when the parts cannot make a safe transfer: no name, a wrong IBAN, or an amount outside what SEPA allows. */
export function epcText(p: { name: string; iban: string; amount: number; reference?: string }): string | null {
  const name = plain(p.name, 70);
  if (!name || !isValidIban(p.iban) || !(p.amount >= 0.01 && p.amount <= 999_999_999.99)) return null;
  const ref = p.reference?.trim() ?? "";
  const structured = validRf(ref) ? ref.replace(/\s/g, "").toUpperCase() : "";
  return ["BCD", "002", "1", "SCT", "", name, normalizeIban(p.iban), `EUR${p.amount.toFixed(2)}`, "", structured, structured ? "" : plain(ref, 140)].join("\n");
}
