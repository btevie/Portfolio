/**
 * What an export would put in a readable file, and when to say so first. Pure and local: it reads the same text the export writes.
 * An export is clear of warnings only when it is encrypted or redacted; otherwise the person is told what is in it, in plain words.
 */
import { findIbans } from "../lib/iban-guard";
import type { AppState } from "../lib/types";

export interface SensitiveCounts { accounts: number; emails: number; phones: number; medicalBills: number }
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const PHONE = /\+\d[\d ()-]{7,}\d/g;

/** Counts what the text holds. A distinct account or address counts once, however often it repeats. */
export function scanSensitive(text: string, state?: Pick<AppState, "invoices">): SensitiveCounts {
  const uniq = (xs: string[]) => new Set(xs.map((x) => x.toLowerCase())).size;
  return {
    accounts: new Set(findIbans(text)).size,
    emails: uniq(text.match(EMAIL) ?? []),
    phones: uniq((text.match(PHONE) ?? []).map((p) => p.replace(/\D/g, ""))),
    medicalBills: state ? state.invoices.filter((i) => i.medical).length : 0,
  };
}

export type ExportKind = "backup" | "findings" | "year_end" | "filtered";
export interface ExportWarning { warn: boolean; title: string; lines: string[]; counts: SensitiveCounts }

/**
 * `redacted` means the figures that identify people were masked; `encrypted` means the file needs a passphrase. Either removes the warning.
 * A backup is never redacted (it must restore exactly), so it warns unless encrypted. Medical bills warn on their own when included.
 */
export function exportWarning(kind: ExportKind, text: string, state: Pick<AppState, "invoices">, opts: { redacted?: boolean; encrypted?: boolean; includeMedical?: boolean } = {}): ExportWarning {
  const counts = scanSensitive(text, state);
  const none: ExportWarning = { warn: false, title: "", lines: [], counts };
  if (opts.encrypted) return none;
  const lines: string[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const medical = kind === "backup" || opts.includeMedical ? counts.medicalBills : 0;
  if (!opts.redacted || kind === "backup") {
    if (counts.accounts) lines.push(`${plural(counts.accounts, "bank account number", "bank account numbers")}`);
    if (counts.emails) lines.push(`${plural(counts.emails, "email address", "email addresses")}`);
    if (counts.phones) lines.push(`${plural(counts.phones, "phone number", "phone numbers")}`);
  }
  if (medical) lines.push(`${plural(medical, "medical bill", "medical bills")} (health information)`);
  if (!lines.length) return none;
  const where = kind === "backup" ? "This backup is not encrypted" : "This file is not masked";
  return { warn: true, title: `${where} and holds sensitive details`, lines: [`It contains ${lines.join(", ")}.`, kind === "backup" ? "Anyone who gets the file can read all of it. Prefer the encrypted backup, and keep this one somewhere private." : "Anyone who gets the file can read these details. Tick the option to hide names and account numbers before sharing it."], counts };
}
