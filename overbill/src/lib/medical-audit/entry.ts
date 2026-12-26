import Papa from "papaparse";
import { parseClaimStatus, parseReasonCodes } from "./denials";
import { minorOf } from "./money";
import type { Estimate } from "./estimate";
import type { Eob, EobAdjustment, PostedAdjustment, ProviderBill, ProviderLine } from "./types";

/** Reads pasted bill lines: code, modifiers, date, units, amount, description (header row optional, commas or tabs). */
export function parseBillLines(text: string, currency: string): ProviderLine[] {
  return rows(text).map((r, i) => ({
    id: `l${i + 1}`, code: r[0]?.toUpperCase() || undefined, modifiers: r[1] ? r[1].toUpperCase().split(/[\s/;+,]+/).filter(Boolean) : undefined, serviceDate: /^\d{4}-\d{2}-\d{2}$/.test(r[2] ?? "") ? r[2] : undefined,
    units: Math.max(1, Math.round(Number(r[3]) || 1)), amountMinor: minorOf(clean(r[4]), currency), description: r[5] || r[0] || "Charge",
    unitMinutes: /min/i.test(r[5] ?? "") ? Number(/(\d+)\s*-?\s*min/i.exec(r[5])?.[1]) || undefined : undefined,
  }));
}

/** Reads pasted EOB lines: code, date, billed, allowed, insurer paid, you owe, description, then optionally claim status (paid, denied, unprocessed, pending) and reason codes as printed (CO-45; PR-1). */
export function parseEobLines(text: string, currency: string): Eob["lines"] {
  return rows(text).map((r, i) => ({ id: `e${i + 1}`, code: r[0]?.toUpperCase() || undefined, serviceDate: /^\d{4}-\d{2}-\d{2}$/.test(r[1] ?? "") ? r[1] : undefined, billedMinor: minorOf(clean(r[2]), currency), allowedMinor: r[3]?.trim() ? minorOf(clean(r[3]), currency) : undefined, insurerPaidMinor: minorOf(clean(r[4]), currency), patientRespMinor: minorOf(clean(r[5]), currency), label: r[6] || r[0] || "EOB line", ...(parseClaimStatus(r[7]) ? { claimStatus: parseClaimStatus(r[7]) } : {}), ...(r[8]?.trim() ? { reasonCodes: parseReasonCodes(r[8]) } : {}) }));
}

const isDate = (s?: string) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? "");
/** Estimate rows "code, amount, description"; a single row holding just an amount is the estimate's total. Null when nothing readable. */
export function parseEstimate(text: string, currency: string, label = "Estimate"): Estimate | null {
  const r = rows(text);
  if (!r.length) return null;
  const id = "estimate", base = { id, label, currency };
  if (r.length === 1 && r[0].length === 1 && /\d/.test(r[0][0])) return { ...base, totalMinor: minorOf(clean(r[0][0]), currency) };
  const lines = r.filter((x) => /\d/.test(x[1] ?? "")).map((x) => ({ code: x[0]?.toUpperCase() || undefined, amountMinor: minorOf(clean(x[1]), currency), description: x[2] || x[0] || "Estimated charge" }));
  return lines.length ? { ...base, lines } : null;
}
/** EOB adjustment rows "code, date, amount, reason". One code may repeat: the amounts are added later. */
export function parseEobAdjustments(text: string, currency: string): EobAdjustment[] {
  return rows(text).filter((x) => /\d/.test(x[2] ?? "")).map((x, i) => ({ id: `ea${i + 1}`, code: x[0]?.toUpperCase() || undefined, serviceDate: isDate(x[1]) ? x[1] : undefined, amountMinor: Math.abs(minorOf(clean(x[2]), currency)), reason: x[3] || undefined }));
}
/** Write-offs the provider's statement posts: "code, date, amount, label". */
export function parsePostedAdjustments(text: string, currency: string): PostedAdjustment[] {
  return rows(text).filter((x) => /\d/.test(x[2] ?? "")).map((x, i) => ({ id: `pa${i + 1}`, code: x[0]?.toUpperCase() || undefined, serviceDate: isDate(x[1]) ? x[1] : undefined, amountMinor: Math.abs(minorOf(clean(x[2]), currency)), label: x[3] || undefined }));
}

const clean = (s?: string) => (s ?? "").replace(/[^\d.-]/g, "");
function rows(text: string): string[][] {
  const out = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true, delimiter: text.includes("\t") ? "\t" : "," }).data.map((r) => r.map((c) => c.trim()));
  return out.length && /^(code|cpt)$/i.test(out[0][0] ?? "") ? out.slice(1) : out;
}

export type { ProviderBill };
