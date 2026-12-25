/**
 * Text that comes from a document or a paste is untrusted. React escapes it when rendering, but invisible and
 * bidirectional control characters can still make one vendor look like another, or reorder what a dispute note says.
 */
/**
 * Characters that show nothing on screen: soft hyphen and grapheme joiner, bidirectional controls and marks, zero-width characters,
 * fillers, interlinear annotations and the Unicode "tag" block (a whole invisible alphabet). One list for every place that strips them.
 */
export const INVISIBLE_CLASS = "\\u00AD\\u034F\\u061C\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\u3164\\uFEFF\\uFFA0\\uFFF9-\\uFFFB\\u{E0000}-\\u{E007F}";
/** Removed, not replaced, so "NL91\u200BABNA" reads as "NL91ABNA" and cannot hide a different account number. Variation selectors go too. */
const FORMAT_CHARS = new RegExp(`[${INVISIBLE_CLASS}\\uFE00-\\uFE0F\\u{E0100}-\\u{E01EF}]`, "gu");
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** One canonical form for everything read from a file, photo, email or paste: NFKC (full-width digits and look-alike forms collapse to plain ones), then invisible and direction-changing characters removed. Newlines and tabs are kept. */
export function canonicalizeText(s: string): string {
  // NFKC leaves the real minus sign and the figure dash alone. A short dash is a minus only when written against a figure ("–5.00"),
  // so "Team plan – seats" keeps its dash.
  return s.normalize("NFKC").replace(/[\u2212\u2012]/g, "-").replace(/(^|[\s(€$£¥])[\u2010\u2011\u2013](?=[€$£¥]?\d[\d.,]*[.,]\d{2}(?!\d))/gm, "$1-").replace(FORMAT_CHARS, "").replace(CONTROL_CHARS, " ");
}

const INVISIBLE = /[\u0000-\u001F\u007F-\u009F­؜᠎​‎‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** Anything shaped like an HTML tag (`<script>`, `<img onerror=…>`, `</b>`). Bounded and linear: no nested quantifiers, so hostile input cannot make it slow. Stored text is never markup. */
const HTML_TAG = /<\/?[A-Za-z!][^<>\n]{0,200}>/g;

export function cleanText(s: string, max: number): string {
  return canonicalizeText(s).replace(HTML_TAG, " ").replace(INVISIBLE, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * Hidden characters that have no honest place on a bill: direction overrides and isolates, tag characters, or a zero-width character
 * wedged between two digits. A byte-order mark, a soft hyphen or an emoji joiner alone is ordinary and does not count.
 */
export const hasSuspiciousHidden = (s: string): boolean => /[\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]|\p{Nd}[\u200B-\u200D\u2060-\u2064\u034F]+\p{Nd}/u.test(s.replace(/\u{1F3F4}[\u{E0020}-\u{E007F}]+/gu, ""));
export const HIDDEN_TEXT_NOTE = "Check this first: the text held characters you cannot see. They were removed before it was read. Compare the figures and the payee with the original.";
