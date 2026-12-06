import { matcher, maskText, privateTerms } from "../lib/redact";
import { findIbans, normalizeIban } from "../lib/iban-guard";
import type { AppState } from "../lib/types";

/** An account number for a shared summary: the country and the last four stay, so two accounts can still be told apart. */
export const maskIban = (iban: string): string => { const n = normalizeIban(iban); return n.length <= 8 ? "••••" : `${n.slice(0, 2)}•• •••• ${n.slice(-4)}`; };
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const PHONE = /\+\d[\d ()-]{7,}\d/g;

/**
 * Text for sharing outside the app (an accountant, a dispute, a screenshot): account numbers keep their country and last four,
 * emails and phone numbers are masked, and so are the profile's own names and invoice numbers. Pattern-based: it hides what it
 * recognises and does not promise that nothing personal remains.
 */
export function redactForShare(text: string, state?: AppState): string {
  let out = text.normalize("NFKC");
  for (const iban of findIbans(out)) {
    // The detector also reads accounts split by dashes, dots or invisible characters, so the replacement accepts the same separators.
    const spaced = new RegExp(iban.split("").join("[\\s\\-.\u200b-\u200f\u2060\ufeff]*"), "gi");
    out = out.replace(spaced, maskIban(iban));
  }
  out = out.replace(EMAIL, "••••@••••").replace(PHONE, "+•• ••••");
  return state ? maskText(out, matcher(privateTerms(state))) : out;
}

/** True while Privacy mode (screen-sharing mask) is on. Exports made then are masked too, so what is shared matches what is shown. */
export const privacyModeOn = (): boolean => typeof document !== "undefined" && document.documentElement.dataset.redact === "1";
