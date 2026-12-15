import Papa from "papaparse";
import { minorOf } from "./money";
import type { Eob, ProviderBill, ProviderLine } from "./types";

/** Reads pasted bill lines: code, modifiers, date, units, amount, description (header row optional, commas or tabs). */
export function parseBillLines(text: string, currency: string): ProviderLine[] {
  return rows(text).map((r, i) => ({
    id: `l${i + 1}`, code: r[0]?.toUpperCase() || undefined, modifiers: r[1] ? r[1].toUpperCase().split(/[\s/;+,]+/).filter(Boolean) : undefined, serviceDate: /^\d{4}-\d{2}-\d{2}$/.test(r[2] ?? "") ? r[2] : undefined,
    units: Math.max(1, Math.round(Number(r[3]) || 1)), amountMinor: minorOf(clean(r[4]), currency), description: r[5] || r[0] || "Charge",
    unitMinutes: /min/i.test(r[5] ?? "") ? Number(/(\d+)\s*-?\s*min/i.exec(r[5])?.[1]) || undefined : undefined,
  }));
}

/** Reads pasted EOB lines: code, date, billed, allowed, insurer paid, you owe, description. */
export function parseEobLines(text: string, currency: string): Eob["lines"] {
  return rows(text).map((r, i) => ({ id: `e${i + 1}`, code: r[0]?.toUpperCase() || undefined, serviceDate: /^\d{4}-\d{2}-\d{2}$/.test(r[1] ?? "") ? r[1] : undefined, billedMinor: minorOf(clean(r[2]), currency), allowedMinor: r[3]?.trim() ? minorOf(clean(r[3]), currency) : undefined, insurerPaidMinor: minorOf(clean(r[4]), currency), patientRespMinor: minorOf(clean(r[5]), currency), label: r[6] || r[0] || "EOB line" }));
}

const clean = (s?: string) => (s ?? "").replace(/[^\d.-]/g, "");
function rows(text: string): string[][] {
  const out = Papa.parse<string[]>(text.trim(), { skipEmptyLines: true, delimiter: text.includes("\t") ? "\t" : "," }).data.map((r) => r.map((c) => c.trim()));
  return out.length && /^(code|cpt)$/i.test(out[0][0] ?? "") ? out.slice(1) : out;
}

export type { ProviderBill };
