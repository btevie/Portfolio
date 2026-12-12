/**
 * Span grounding: a value a model reported only counts when it can be pointed to in the document text it was read from.
 * Anything that cannot be anchored becomes `needs_review` with a null value, so an invented figure never reaches a dispute.
 * Offsets are into the NFC-normalised text (and, when pages are given, into that page's text).
 */
export interface SourceSpan {
  text: string; start: number; end: number;
  /** 1-based page, when the source is paged. */
  page?: number;
  /** [x0, y0, x1, y1] on the page, when the layout reader supplied one. Checked for sanity, never invented. */
  bbox?: [number, number, number, number];
}
export type Grounded<T> =
  | { status: "grounded"; value: T; span: SourceSpan }
  | { status: "needs_review"; value: null; reason: string };

/** A one- or two-character needle would "anchor" almost anywhere. */
export const MIN_ANCHOR = 3;
const MAX_NEEDLE = 400;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nfc = (s: string) => s.normalize("NFC");
const flex = (needle: string) => new RegExp(nfc(needle).trim().split(/\s+/).map(esc).join("\\s+"), "iu");

/** Where `needle` appears in `source` (whitespace and case flexible, otherwise word for word), or null. */
export function anchorText(source: string, needle: string, pages?: readonly string[]): SourceSpan | null {
  const n = nfc(needle).trim();
  if (n.length < MIN_ANCHOR || n.length > MAX_NEEDLE) return null;
  const rx = flex(n);
  const find = (s: string, page?: number): SourceSpan | null => {
    const t = nfc(s), m = rx.exec(t);
    return m ? { text: m[0], start: m.index, end: m.index + m[0].length, ...(page ? { page } : {}) } : null;
  };
  if (pages?.length) {
    for (let p = 0; p < pages.length; p++) { const hit = find(pages[p], p + 1); if (hit) return hit; }
    return null;
  }
  return find(source);
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
/** True when a claimed span really is that text in the source (a fabricated quote, offset, page or box fails). */
export function verifySpan(source: string, span: SourceSpan | null | undefined, pages?: readonly string[]): boolean {
  if (!span || typeof span.text !== "string" || !Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < 0 || span.end <= span.start) return false;
  if (span.text.trim().length < MIN_ANCHOR) return false;
  if (span.page !== undefined && (!Number.isInteger(span.page) || span.page < 1 || (pages && span.page > pages.length))) return false;
  if (span.bbox && (span.bbox.length !== 4 || !span.bbox.every(finite) || span.bbox[2] <= span.bbox[0] || span.bbox[3] <= span.bbox[1] || span.bbox.some((v) => v < 0))) return false;
  const t = nfc(span.page && pages ? pages[span.page - 1] ?? "" : source);
  if (span.end > t.length) return false;
  const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  return squash(t.slice(span.start, span.end)) === squash(nfc(span.text));
}

/** The value if its supporting quote is in the source, otherwise `needs_review` and null. */
export function groundOrReview<T>(source: string, value: T, quote: string | null | undefined, pages?: readonly string[]): Grounded<T> {
  if (value === null || value === undefined || value === "") return { status: "needs_review", value: null, reason: "No value was given." };
  if (!quote) return { status: "needs_review", value: null, reason: "No source quote was given." };
  const span = anchorText(source, quote, pages);
  return span ? { status: "grounded", value, span } : { status: "needs_review", value: null, reason: "The quoted text is not in the document." };
}
