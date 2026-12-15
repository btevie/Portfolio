import { normalizeInvoiceNumber } from "../audit/normalize";

/**
 * Works out, from the text of each page, which pages belong to which invoice and whether any page of an invoice is missing.
 * Conservative on purpose: a PDF is split only when two different invoice numbers head different pages, or when "Page 1 of N"
 * starts over. Pages with neither stay with the invoice before them, so a single bill is never cut in half.
 */

const NUMBER_LABEL = "(?:invoice|inv\\.?|facture|factuur|rechnung|factura|fattura|bill|credit\\s+note|gutschrift|creditnota)";
const NUMBER_WORD = "(?:no\\.?|nr\\.?|number|num(?:ber|mer|éro|ero)?|#|n°|nº|nummer|numero|número)";
const INVOICE_NO = new RegExp(`\\b${NUMBER_LABEL}\\s*${NUMBER_WORD}\\s*[:#.]?\\s*([A-Z0-9][A-Z0-9\\-/._]{0,30})`, "i");
const INVOICE_NO_GERMAN = /\b(?:rechnungsnummer|rechnungs-nr\.?|factuurnummer|factuurnr\.?|numéro\s+de\s+facture|n°\s*de\s+facture)\s*[:#.]?\s*([A-Z0-9][A-Z0-9\-/._]{0,30})/i;
const PAGE_WORD = "(?:page|pagina|p[áa]gina|seite|blz\\.?|pag\\.?|stran[ay]|sivu)";
const PAGE_OF = new RegExp(`\\b${PAGE_WORD}\\s*(\\d{1,3})\\s*(?:of|/|von|de|van|sur|di|z|av|av\\s+totalt)\\s*(\\d{1,3})\\b`, "i");
const HEADER_LINES = 15;
/** Sheets that say nothing about an invoice number must still be able to continue the one before. */
const NOISE = /^(?:and|the|of|date|no|number|for|to|from|was|is|on|due|total)$/i;

export interface PageMarker { page: number; of: number }
export interface PdfInvoiceGroup {
  /** 1-based PDF page numbers. */
  pages: number[];
  /** The invoice number printed in the heading of the group's pages, if any. */
  number?: string;
  text: string;
  /** The "Page X of Y" markers found, in page order. */
  markers: PageMarker[];
  /** Page numbers ("Page N of Y") that the markers say exist but this group does not hold. */
  missing: number[];
  /** What the markers say the invoice's page count is. */
  declaredPages?: number;
}

const clean = (n: string) => n.replace(/[.,;:]+$/, "");
const hasDigit = (s: string) => /\d/.test(s);

export function pageMarker(text: string): PageMarker | null {
  const m = PAGE_OF.exec(text);
  if (!m) return null;
  const page = Number(m[1]), of = Number(m[2]);
  return page >= 1 && of >= 1 && page <= of ? { page, of } : null;
}

/** The invoice number printed in the top of a page, or null. */
export function headingNumber(text: string): string | null {
  const head = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, HEADER_LINES).join("\n");
  const m = INVOICE_NO_GERMAN.exec(head) ?? INVOICE_NO.exec(head);
  const n = m ? clean(m[1]) : "";
  return n && hasDigit(n) && !NOISE.test(n) && normalizeInvoiceNumber(n) ? n : null;
}

/** Page numbers 1..of that no page of the group carries. Empty when the markers are consistent and complete. */
function missingOf(markers: PageMarker[]): { missing: number[]; declared?: number } {
  if (!markers.length) return { missing: [] };
  const counts = new Map<number, number>();
  for (const m of markers) counts.set(m.of, (counts.get(m.of) ?? 0) + 1);
  const declared = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  const seen = new Set(markers.map((m) => m.page)); // a page that disagrees about the total still exists
  const missing: number[] = [];
  for (let p = 1; p <= declared; p++) if (!seen.has(p)) missing.push(p);
  return { missing, declared };
}

export function analyzePages(pages: readonly string[]): PdfInvoiceGroup[] {
  const groups: { idx: number[]; number?: string; markers: PageMarker[] }[] = [];
  let cur: (typeof groups)[number] | null = null;
  pages.forEach((text, i) => {
    const num = headingNumber(text), mk = pageMarker(text);
    const differentNumber = !!(cur && num && cur.number && normalizeInvoiceNumber(num) !== normalizeInvoiceNumber(cur.number));
    const restarted = !!(cur && mk && mk.page === 1 && cur.markers.length > 0);
    if (!cur || differentNumber || restarted) { cur = { idx: [], markers: [] }; groups.push(cur); }
    cur.idx.push(i);
    if (num && !cur.number) cur.number = num;
    if (mk) cur.markers.push(mk);
  });
  return groups.map((g) => {
    const { missing: gap, declared } = missingOf(g.markers);
    // A page with no "Page X of Y" mark could be the one the markers say is absent, so a gap is only called missing when no such page can fill it.
    const unmarked = g.idx.length - g.markers.length, missing = gap.length <= unmarked ? [] : gap;
    return { pages: g.idx.map((i) => i + 1), ...(g.number ? { number: g.number } : {}), text: g.idx.map((i) => pages[i]).join("\n"), markers: g.markers, missing, ...(declared ? { declaredPages: declared } : {}) };
  });
}

/** One plain sentence about missing pages, or null when the invoice is complete. */
export function missingPageNote(g: PdfInvoiceGroup, index: number, count: number): string | null {
  if (!g.missing.length) return null;
  const which = g.missing.length === 1 ? `page ${g.missing[0]}` : `pages ${g.missing.join(", ")}`;
  const where = count > 1 ? `Invoice ${index + 1} of ${count} in this file${g.number ? ` (${g.number})` : ""}` : "This invoice";
  return `${where} says it has ${g.declaredPages} pages, but ${which} ${g.missing.length === 1 ? "is" : "are"} missing from the file. Line items or the total may be on ${g.missing.length === 1 ? "it" : "them"}, so check the figures before relying on them.`;
}

/** A short label such as "Invoice INV-2 (pages 3–4)". */
export function groupLabel(g: PdfInvoiceGroup): string {
  const first = g.pages[0], last = g.pages[g.pages.length - 1];
  const range = g.pages.length === 1 ? `page ${first}` : g.pages.every((p, i) => p === first + i) ? `pages ${first}–${last}` : `pages ${g.pages.join(", ")}`;
  return `${g.number ? `Invoice ${g.number}` : "Invoice"} (${range})`;
}
