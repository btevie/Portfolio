import { normalizeVendor } from "../audit/normalize";
import type { CodingEntry, Invoice, ISODate, Vendor } from "../types";

export interface BucketSuggestion { bucket: string; confidence: "high" | "medium" | "low"; basis: string }

const words = (inv: Invoice): Set<string> => new Set(inv.lineItems.flatMap((l) => l.description.normalize("NFKC").toLowerCase().split(/[^\p{L}]+/u)).filter((w) => w.length >= 3 && !/^(the|and|for|per|van|het|een|fee|total|tax|vat|btw)$/.test(w)));
const jaccard = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / (a.size + b.size - n); };
export const cleanBucket = (b: string): string => b.normalize("NFKC").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 60);

/**
 * A bucket for a bill from how the same vendor's bills were coded before. Only the person's own (manual) codings teach it, so a wrong
 * automatic guess is never repeated as if it were fact. Order: a past bill with similar lines, then the vendor's usual bucket, then the vendor category.
 * Deterministic: ties go to the later bill, then the bucket name.
 */
export function suggestBucket(inv: Invoice, invoices: Invoice[], coding: Record<string, CodingEntry> | undefined, vendors: Vendor[]): BucketSuggestion {
  const key = normalizeVendor(inv.vendorName);
  const taught = invoices
    .filter((i) => i.id !== inv.id && !i.isCredit && (i.vendorId === inv.vendorId || normalizeVendor(i.vendorName) === key) && coding?.[i.id]?.by === "manual")
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const mine = words(inv);
  let best: { inv: Invoice; score: number } | null = null;
  for (const t of taught) { const score = jaccard(mine, words(t)); if (score >= 0.5 && (!best || score > best.score)) best = { inv: t, score }; }
  if (best) return { bucket: coding![best.inv.id].bucket, confidence: "high", basis: `Lines match bill ${best.inv.number} (${Math.round(best.score * 100)}% alike), which you coded.` };
  if (taught.length) {
    const counts = new Map<string, number>();
    for (const t of taught) counts.set(coding![t.id].bucket, (counts.get(coding![t.id].bucket) ?? 0) + 1);
    const [bucket, n] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    return { bucket, confidence: n / taught.length >= 0.6 && taught.length >= 2 ? "medium" : "low", basis: `${n} of this vendor's ${taught.length} coded bill${taught.length === 1 ? "" : "s"} used it.` };
  }
  const cat = vendors.find((v) => v.id === inv.vendorId)?.category ?? "Other";
  return { bucket: cat, confidence: "low", basis: `No coded bills from this vendor yet: using its category.` };
}

/** Codes every uncoded bill (optionally only those dated in a period). Existing codings, manual or automatic, are never touched. */
export function autoCode(invoices: Invoice[], vendors: Vendor[], coding: Record<string, CodingEntry> | undefined, on: ISODate, period?: string): Record<string, CodingEntry> {
  const out: Record<string, CodingEntry> = {};
  for (const inv of invoices) {
    if (inv.isCredit || coding?.[inv.id] || (period && !inv.date.startsWith(period))) continue;
    const s = suggestBucket(inv, invoices, coding, vendors);
    out[inv.id] = { bucket: s.bucket, by: "auto", at: on, basis: s.basis };
  }
  return out;
}
