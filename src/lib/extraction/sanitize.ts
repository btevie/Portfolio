/**
 * Text that comes from a document or a paste is untrusted. React escapes it when rendering, but invisible and
 * bidirectional control characters can still make one vendor look like another, or reorder what a dispute note says.
 */
/** Bidirectional controls (U+202A–202E, U+2066–2069, marks) and zero-width characters (U+200B–200D, U+2060, U+FEFF): removed, not replaced, so "NL91\u200BABNA" reads as "NL91ABNA" and cannot hide a different account number. */
const FORMAT_CHARS = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** One canonical form for everything read from a file, photo, email or paste: NFKC (full-width digits and look-alike forms collapse to plain ones), then invisible and direction-changing characters removed. Newlines and tabs are kept. */
export function canonicalizeText(s: string): string {
  return s.normalize("NFKC").replace(FORMAT_CHARS, "").replace(CONTROL_CHARS, " ");
}

const INVISIBLE = /[\u0000-\u001F\u007F-\u009F­؜᠎​‎‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** Anything shaped like an HTML tag (`<script>`, `<img onerror=…>`, `</b>`). Bounded and linear: no nested quantifiers, so hostile input cannot make it slow. Stored text is never markup. */
const HTML_TAG = /<\/?[A-Za-z!][^<>\n]{0,200}>/g;

export function cleanText(s: string, max: number): string {
  return canonicalizeText(s).replace(HTML_TAG, " ").replace(INVISIBLE, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
