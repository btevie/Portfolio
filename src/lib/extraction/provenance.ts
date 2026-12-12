/**
 * How much each header field can be trusted, and why, so the review screen can say more than "confirm this".
 *   verified  found word for word in the source AND an independent check agrees (the lines foot to the total; the dates are real and in order)
 *   read      found word for word in the source, nothing independent to check it against
 *   inferred  not found word for word, flagged by the reader, or worked out rather than read
 *   missing   no value
 * Pure and local: it looks only at the text the figures were read from and the figures themselves. It never changes a value.
 */
import { toMinor } from "../engine/minor";
import { parseISO } from "../audit/normalize";
import { markSource } from "./source-marks";
import type { ExtractedInvoice, FieldKey } from "./types";

export type Tier = "verified" | "read" | "inferred" | "missing";
export interface FieldProvenance {
  field: FieldKey; tier: Tier; why: string;
  /** Character range of the match in `rawText`, when it was found. Lets the review screen scroll to it. */
  at?: { start: number; end: number };
}
export const TIER_LABEL: Record<Tier, string> = { verified: "Checked", read: "Read from the bill", inferred: "Guessed: please check", missing: "Not found" };
export const TIER_RANK: Record<Tier, number> = { missing: 0, inferred: 1, read: 2, verified: 3 };

const SYMBOL: Record<string, string> = { EUR: "€", GBP: "£", USD: "$", JPY: "¥" };
const LABEL: Record<FieldKey, string | null> = { vendorName: "Vendor", number: "Invoice number", date: "Invoice date", dueDate: "Due date", total: "Total", currency: null };

/** True when the lines, discounts, fees and tax add up to the total to the minor unit (or to one unit per taxed line, which is how two systems round). */
function foots(e: ExtractedInvoice): boolean {
  if (!e.lines.length || !/^\d+(\.\d+)?$/.test(e.total)) return false;
  const c = e.currency, m = (v: string) => toMinor(v || "0", c);
  const lines = e.lines.reduce((s, l) => s + m(l.total), BigInt(0));
  const net = lines - m(e.discounts) + m(e.fees);
  const allow = BigInt(Math.max(1, e.lines.length));
  const diff = (x: bigint) => { const d = x - m(e.total); return d < BigInt(0) ? -d : d; };
  return diff(net + m(e.taxAmount)) <= allow || diff(net) <= allow;
}

export function fieldProvenance(e: ExtractedInvoice): Record<FieldKey, FieldProvenance> {
  const text = e.rawText ?? "", doubt = new Set(e.lowConfidence);
  const { segments } = text ? markSource(text, e) : { segments: [] };
  const where = (label: string | null): FieldProvenance["at"] => {
    if (!label) return undefined;
    let at = 0;
    for (const s of segments) { const start = at; at += s.text.length; if (s.field === label) return { start, end: at }; }
    return undefined;
  };
  const value: Record<FieldKey, string> = { vendorName: e.vendorName, number: e.number, date: e.date, dueDate: e.dueDate, currency: e.currency, total: e.total };
  const out = {} as Record<FieldKey, FieldProvenance>;
  for (const field of Object.keys(value) as FieldKey[]) {
    const v = (value[field] ?? "").trim();
    if (!v) { out[field] = { field, tier: "missing", why: "Nothing was read for this." }; continue; }
    const at = where(LABEL[field]);
    if (doubt.has(field)) { out[field] = { field, tier: "inferred", why: "The reader was not sure of this one.", ...(at ? { at } : {}) }; continue; }
    if (field === "currency") {
      const seen = !!text && (new RegExp(`\\b${v}\\b`).test(text) || (SYMBOL[v] !== undefined && text.includes(SYMBOL[v])));
      out[field] = seen ? { field, tier: "read", why: "The currency is written on the bill." } : { field, tier: "inferred", why: "The bill does not name the currency; your default was used." };
      continue;
    }
    if (!at) {
      // A csv or typed bill has no free text to point at: it is read as given. Anything else not found in its own source was worked out.
      out[field] = e.method === "csv" || e.method === "mock-demo" ? { field, tier: "read", why: "Taken as given in the file." } : { field, tier: "inferred", why: text ? "This does not appear in the text word for word." : "There is no source text to compare it with." };
      continue;
    }
    if (field === "total" && foots(e) && !e.subtotalCalculated) { out[field] = { field, tier: "verified", why: "Found on the bill, and the lines add up to it.", at }; continue; }
    if (field === "total" && e.subtotalCalculated) { out[field] = { field, tier: "read", why: "Found on the bill. The subtotal was added up from the lines, so it is no second opinion.", at }; continue; }
    if ((field === "date" || field === "dueDate") && parseISO(v) !== null && (field === "date" || !e.date || e.dueDate >= e.date)) { out[field] = { field, tier: "verified", why: "A real date, found on the bill" + (field === "dueDate" && e.date ? ", and not before the invoice date." : "."), at }; continue; }
    out[field] = { field, tier: "read", why: "Found on the bill word for word.", at };
  }
  return out;
}

/** Fields below "read", in the order a person should look at them. */
export function needsLook(p: Record<FieldKey, FieldProvenance>): FieldKey[] {
  return (Object.values(p).filter((x) => x.tier === "inferred" || x.tier === "missing").sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier]).map((x) => x.field));
}
