import { isDuplicateCopy, DUPLICATE_COPY_WINDOW_DAYS } from "./audit/history";
import { D } from "./audit/money";
import { daysBetween, normalizeInvoiceNumber, normalizeVendor, parseISO } from "./audit/normalize";
import { formatMoney } from "./audit/money";
import { sha256Hex } from "./state-ledger";
import type { BillResend, Invoice } from "./types";

/**
 * Catching the same bill arriving twice, at the moment it is added, instead of silently saving a second record.
 * Pure and deterministic: the same bills always give the same answer, and nothing leaves the device.
 */
export type DupeKind = "same-file" | "resend" | "overlap";
export type DupeChoice = "skip" | "link" | "keep";
export interface ImportDupe {
  kind: DupeKind;
  /** The bill already saved that this one repeats or overlaps. */
  match: Invoice;
  headline: string;
  /** What matched, in plain words. */
  detail: string;
  /** "Link as re-sent copy" only makes sense when the figures are the same bill; an overlap with different figures is skip or keep. */
  canLink: boolean;
}

/** The same pasted text, however it is spaced or capitalised, gives the same fingerprint. */
export const textFingerprint = (text: string): string => sha256Hex(text.replace(/\s+/g, " ").trim().toLowerCase());

/** SHA-256 of a file's exact bytes, or null where the browser cannot compute it. */
export async function bytesFingerprint(data: ArrayBuffer): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    return [...new Uint8Array(await subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}

const real = (i: Invoice) => i.source !== "demo" && i.extraction !== "mock";
const gap = (a: Invoice, b: Invoice): number => {
  const x = parseISO(a.date), y = parseISO(b.date);
  return x === null || y === null ? Number.POSITIVE_INFINITY : Math.abs(daysBetween(x, y));
};
const nearest = (c: Invoice, list: Invoice[]): Invoice => [...list].sort((a, b) => gap(c, a) - gap(c, b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];

/**
 * Does this bill repeat one already saved? `sha` is the fingerprint of the file or text it was read from.
 * Order of certainty: the very same file; the same bill sent again (vendor, number, total and date agree); an overlap
 * (same number with a different total, or the same vendor, total and date when a number is missing).
 */
export function findImportDupe(c: Invoice, existing: Invoice[], sha?: string | null): ImportDupe | null {
  const pool = existing.filter((o) => o.id !== c.id && real(o) && !!o.isCredit === !!c.isCredit);
  const money = (i: Invoice, v = i.total) => formatMoney(v, i.currency);
  const label = (i: Invoice) => `${i.vendorName} ${i.number.trim() ? `#${i.number.trim()}` : "(no number)"}`;

  const sameFile = sha ? pool.filter((o) => o.sourceSha256 === sha || (o.resends ?? []).some((r) => r.sha256 === sha)) : [];
  if (sameFile.length) {
    const m = nearest(c, sameFile);
    return { kind: "same-file", match: m, canLink: true, headline: "You already added this exact file", detail: `It is byte-for-byte the file behind ${label(m)}, dated ${m.date}, ${money(m)}.` };
  }

  const resent = pool.filter((o) => isDuplicateCopy(o, c));
  if (resent.length) {
    const m = nearest(c, resent);
    const days = gap(c, m);
    return { kind: "resend", match: m, canLink: true, headline: "This looks like a re-sent copy of a bill you already have",
      detail: `Same vendor, invoice number and total (${money(m)}) as ${label(m)}${days === 0 ? ", with the same date" : `, dated ${days} day${days === 1 ? "" : "s"} apart`}.` };
  }

  const number = normalizeInvoiceNumber(c.number);
  const sameVendor = pool.filter((o) => normalizeVendor(o.vendorName) === normalizeVendor(c.vendorName) && o.currency === c.currency);
  const revised = number ? sameVendor.filter((o) => normalizeInvoiceNumber(o.number) === number && !D(o.total).eq(D(c.total))) : [];
  if (revised.length) {
    const m = nearest(c, revised);
    return { kind: "overlap", match: m, canLink: false, headline: "This invoice number is already saved with a different total",
      detail: `${label(m)} is saved as ${money(m)} and this one says ${money(c)}. It may be a corrected version, or a misread.` };
  }
  const unnumbered = sameVendor.filter((o) => (!number || !normalizeInvoiceNumber(o.number)) && D(o.total).eq(D(c.total)) && gap(c, o) <= DUPLICATE_COPY_WINDOW_DAYS);
  if (unnumbered.length) {
    const m = nearest(c, unnumbered);
    return { kind: "overlap", match: m, canLink: false, headline: "A bill with the same vendor, total and date is already saved",
      detail: `${label(m)}, ${money(m)}, dated ${m.date}. One of the two has no invoice number, so Overbill cannot tell if it is the same bill.` };
  }
  return null;
}

/** The saved bill with one more re-send recorded. The same file on the same day is not added twice. */
export function withResend(inv: Invoice, r: BillResend): Invoice {
  const seen = inv.resends ?? [];
  // The same file on the same day is one re-send, whatever it was called; without a fingerprint the name has to agree.
  if (seen.some((x) => x.on === r.on && (r.sha256 && x.sha256 ? x.sha256 === r.sha256 : x.sha256 === r.sha256 && x.file === r.file))) return inv;
  return { ...inv, resends: [...seen, r].slice(-50) };
}
