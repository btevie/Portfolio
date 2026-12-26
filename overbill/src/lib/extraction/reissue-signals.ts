/**
 * Hints that a PDF may be an edited or reissued bill. Advisory only: they are shown, never added to the doubts, never block a
 * confirmation and never make a finding. Ordinary software changes PDF dates and layouts all the time.
 */
import type { Invoice } from "../types";

export interface PdfMeta { created?: string; modified?: string; producer?: string }

const DAY = 86_400_000;
/** PDF dates look like "D:20261103141500+01'00'". Only the day matters here. */
const day = (v: string | undefined) => { const m = /^(?:D:)?(\d{4})(\d{2})(\d{2})/.exec(v ?? ""); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
const EDITORS = /\b(ilovepdf|sejda|pdfescape|smallpdf|photoshop|pdf-?xchange editor|foxit phantom|nitro pro)\b/i;

export function metadataAdvisories(meta: PdfMeta | undefined): string[] {
  const out: string[] = [];
  const a = day(meta?.created), b = day(meta?.modified);
  if (a !== null && b !== null && b - a > DAY) out.push(`This PDF was changed ${Math.round((b - a) / DAY)} days after it was made. That is often harmless; compare it with any earlier copy.`);
  const tool = EDITORS.exec(meta?.producer ?? "")?.[1];
  if (tool) out.push(`This PDF was last saved with ${tool}, a tool that can edit PDFs.`);
  return out;
}

const hash = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36); };

/** A fingerprint of the headings and fixed wording: lines carrying an amount change every month, so they are left out. Hashes only. */
export function layoutPrint(pageLines: readonly (readonly string[])[]): string {
  const words = pageLines.flat().filter((l) => !/\d[.,]\d{2}(?!\d)/.test(l)).map((l) => l.toLowerCase().replace(/[^\p{L}]+/gu, " ").trim()).filter((l) => l.length >= 3);
  return [...new Set(words.map(hash))].sort().slice(0, 60).join(".");
}

/** Share of the two fingerprints that match, or null when either is too small to say anything. */
export function layoutSimilarity(a: string, b: string): number | null {
  const x = new Set(a.split(".").filter(Boolean)), y = new Set(b.split(".").filter(Boolean));
  if (x.size < 5 || y.size < 5) return null;
  const both = [...x].filter((h) => y.has(h)).length;
  return both / (x.size + y.size - both);
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Against the saved bill with the same number if there is one, otherwise the latest from the same vendor. */
export function layoutAdvisories(e: { vendorName: string; number: string; layoutPrint?: string }, invoices: readonly Invoice[]): string[] {
  if (!e.layoutPrint) return [];
  const mine = invoices.filter((i) => i.layoutPrint && same(i.vendorName, e.vendorName)).sort((a, b) => b.createdAt - a.createdAt);
  const twin = e.number ? mine.find((i) => same(i.number, e.number)) : undefined;
  const prior = twin ?? mine[0];
  const s = prior ? layoutSimilarity(e.layoutPrint, prior.layoutPrint!) : null;
  if (s === null || s >= 0.4) return [];
  return [twin ? `This looks like a reissue of ${twin.number}, and it is laid out differently. Check the amounts and where it asks you to pay.`
    : `This is laid out differently from the last bill from ${prior!.vendorName}. Suppliers do change templates; check where it asks you to pay.`];
}
