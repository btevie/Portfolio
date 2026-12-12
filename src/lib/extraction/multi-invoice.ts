/**
 * Combined PDFs and tax basis. Segmentation builds on `analyzePages`; the tax check is integer minor units with no tolerance
 * beyond one minor unit of rounding per taxed line, so a line-to-total check is exact rather than "close enough".
 */
import { analyzePages, groupLabel, headingNumber, type PdfInvoiceGroup } from "./pdf-pages";
import { splitByInvoiceNumber } from "./split";
import { looseAmount } from "./loose";
import { fromMinor, mulMinor, toMinor } from "../engine/minor";
import { D } from "../audit/money";
import type { ExtractedInvoice } from "./types";

const ZERO = BigInt(0);
const absB = (n: bigint) => (n < ZERO ? -n : n);
const TOTAL_ROW = /^\s*(?:grand\s+total|total\s+due|amount\s+due|balance\s+due|totaal(?:\s+te\s+betalen)?|te\s+betalen|total(?:\s+amount)?)\b[^\d\n-]{0,24}([-−]?\s*[€$£]?\s*\d[\d.,\s]*\d)\s*$/im;
const INV_REF = /\b(?:inv(?:oice)?|factuur|rechnung)[\s.#:no-]*([A-Z0-9][A-Z0-9\-/]{2,24})\b/gi;

export interface Segment { group: PdfInvoiceGroup; label: string; totalFound?: string }
export interface SegmentedPdf {
  combined: boolean;
  segments: Segment[];
  /** A statement page that only lists the invoices in the file: its figures repeat the invoices and must not be added to them. */
  summaryPages: number[];
  note: string | null;
}

/** Statement/summary page: lists several different invoice numbers and has no invoice number of its own heading. */
function isSummaryPage(text: string, own: string | null): boolean {
  if (own) return false;
  const refs = new Set([...text.matchAll(INV_REF)].map((m) => m[1].toUpperCase().replace(/[^A-Z0-9]/g, "")));
  return refs.size >= 3 && /statement|overzicht|summary|account\s+activity/i.test(text.split(/\r?\n/).slice(0, 12).join("\n"));
}

/** Several bills in one file → one segment per bill, each with the total printed on it. A summary page is set aside, never counted as a bill. */
export function segmentPdf(pages: readonly string[]): SegmentedPdf {
  const summaryPages: number[] = [];
  const keep: string[] = [], keepIdx: number[] = [];
  pages.forEach((t, i) => {
    const own = /^\s*(?:invoice|factuur|rechnung)\b[^\n]*\d/im.test(t.split(/\r?\n/).slice(0, 8).join("\n")) ? "x" : null;
    if (isSummaryPage(t, own)) summaryPages.push(i + 1); else { keep.push(t); keepIdx.push(i + 1); }
  });
  const segmentOf = (real: PdfInvoiceGroup): Segment => {
    const m = [...real.text.split(/\r?\n/)].reverse().map((l) => TOTAL_ROW.exec(l)).find(Boolean);
    const total = m ? looseAmount(m[1].replace(/[−-]/g, "").trim()) : null;
    return { group: real, label: groupLabel(real), ...(total ? { totalFound: total } : {}) };
  };
  // A page (or run of pages) can hold more than one bill: two receipts on a sheet. Each different invoice number heading starts its own segment.
  const segments: Segment[] = analyzePages(keep).flatMap((g): Segment[] => {
    const real = { ...g, pages: g.pages.map((p) => keepIdx[p - 1]) };
    const parts = splitByInvoiceNumber(real.text);
    if (parts.length < 2) return [segmentOf(real)];
    const { number: _n, declaredPages: _d, ...rest } = real; void _n; void _d;
    return parts.map((text) => { const n = headingNumber(text); return segmentOf({ ...rest, text, ...(n ? { number: n } : {}), markers: [], missing: [] }); });
  });
  const combined = segments.length > 1;
  const nums = segments.map((s) => s.group.number).filter(Boolean);
  const dup = nums.find((n, i) => nums.indexOf(n) !== i);
  return { combined, segments, summaryPages, note: combined
    ? `This file holds ${segments.length} separate bills${summaryPages.length ? ` and a summary page (page ${summaryPages.join(", ")}) that only repeats them` : ""}. Each is checked on its own${dup ? `; invoice ${dup} appears twice` : ""}.`
    : summaryPages.length ? `Page ${summaryPages.join(", ")} looks like a statement summary. It repeats the bills and is not added to them.` : null };
}

// ---- tax basis ----

export type Basis = "inclusive" | "exclusive";
const INCL = /\b(?:incl(?:\.|usive|uding)?\.?\s*(?:vat|btw|tax|gst)|inclusief\s*(?:btw|bTW)|(?:vat|btw|tax)\s*incl(?:\.|uded)?|incl\.?\s*btw|brutto|gross)\b/i;
const EXCL = /\b(?:excl(?:\.|usive|uding)?\.?\s*(?:vat|btw|tax|gst)|exclusief\s*btw|ex\.?\s*(?:vat|btw|tax)|(?:vat|btw|tax)\s*excl(?:\.|uded)?|netto|net\s+of\s+(?:vat|tax))\b/i;

/** What a line's own words say about tax, or null when they say nothing. */
export const lineBasis = (description: string): Basis | null => (INCL.test(description) ? "inclusive" : EXCL.test(description) ? "exclusive" : null);

export interface TaxBasisReport {
  basis: Basis | "mixed" | "unknown";
  inclusive: number[];
  exclusive: number[];
  /** Exact check, minor units; absent when the invoice has no total or the basis is unknown. */
  expectedMinor?: bigint; statedMinor?: bigint; diffMinor?: bigint;
  taxMinor?: bigint;
  status: "ok" | "off" | "na";
  message: string;
}

type TaxLine = Pick<ExtractedInvoice["lines"][number], "description" | "total" | "taxRate">;

/**
 * Mixed tax-inclusive and tax-exclusive lines on one bill. Inclusive lines already hold their tax; exclusive lines get it added.
 * `docBasis` (e.g. from a "Prices include VAT" footer) applies to lines that do not say. Lines with no rate carry no tax.
 */
export function taxBasisCheck(e: Pick<ExtractedInvoice, "lines" | "discounts" | "total" | "currency" | "taxRate" | "taxAmount">, docBasis?: Basis): TaxBasisReport {
  const cur = e.currency, lines: TaxLine[] = e.lines;
  const basisOf = lines.map((l) => lineBasis(l.description) ?? docBasis ?? null);
  const inclusive = basisOf.flatMap((b, i) => (b === "inclusive" ? [i] : []));
  const exclusive = basisOf.flatMap((b, i) => (b === "exclusive" ? [i] : []));
  const basis: TaxBasisReport["basis"] = inclusive.length && exclusive.length ? "mixed" : inclusive.length ? "inclusive" : exclusive.length ? "exclusive" : "unknown";
  if (basis === "unknown" || !/^\d+(\.\d+)?$/.test((e.total ?? "").trim())) return { basis, inclusive, exclusive, status: "na", message: basis === "unknown" ? "No line says whether its price includes tax." : "No total to check against." };
  let sum = ZERO, tax = ZERO, taxedLines = 0;
  lines.forEach((l, i) => {
    const gross = toMinor(l.total, cur), rate = l.taxRate ?? e.taxRate;
    if (!rate || D(rate).lte(0)) { sum += gross; return; }
    taxedLines++;
    if (basisOf[i] === "inclusive") {
      const net = toMinor(D(l.total).div(D(rate).plus(100)).times(100).toFixed(8), cur); // rounded once
      tax += gross - net; sum += gross;
    } else {
      const t = mulMinor(l.total, D(rate).div(100).toFixed(8), cur);
      tax += t; sum += gross + t;
    }
  });
  const expectedMinor = sum - toMinor(e.discounts || "0", cur), statedMinor = toMinor(e.total, cur), diffMinor = statedMinor - expectedMinor;
  const ok = absB(diffMinor) <= BigInt(taxedLines); // at most one minor unit of rounding per taxed line
  const f = (n: bigint) => `${cur} ${fromMinor(n, cur)}`;
  const mixedNote = basis === "mixed" ? "Some lines include tax and some do not. " : "";
  return { basis, inclusive, exclusive, expectedMinor, statedMinor, diffMinor, taxMinor: tax, status: ok ? "ok" : "off",
    message: ok ? `${mixedNote}Lines, with tax counted once per line, add up to ${f(statedMinor)}.` : `${mixedNote}Counting tax once per line gives ${f(expectedMinor)}, but the total says ${f(statedMinor)} (${diffMinor > ZERO ? "+" : "−"}${fromMinor(absB(diffMinor), cur)}).` };
}
