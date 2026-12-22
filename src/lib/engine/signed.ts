/**
 * Reading a signed amount from a document. Accounting files write a negative as "-5.00", "−5.00" (true minus), "(5.00)", "5.00-" or "5.00 CR".
 * Returns the sign and the bare figure, so the caller reads the digits with its own locale rules. Never guesses: two different signals that
 * disagree ("5.00 DR" next to a minus) or a doubled sign ("--5") read as nothing at all, so a sign cannot be flipped by accident.
 */
const MINUS = /^[-−–‒]/;
const TRAIL = /[-−–‒]$/;

export function splitSign(raw: string): { negative: boolean; core: string } | null {
  let t = raw.trim();
  if (!t) return null;
  let negative = false, positiveMark = false;
  const cr = /\s*\b(?:CR|CREDIT|REVERSAL)\b\.?$|^\b(?:CR|CREDIT|REVERSAL)\b\.?\s*/i, dr = /\s*\bDR\b\.?$|^\bDR\b\.?\s*/i;
  if (cr.test(t)) { negative = true; t = t.replace(cr, "").trim(); }
  else if (dr.test(t)) { positiveMark = true; t = t.replace(dr, "").trim(); }
  t = t.replace(/^[€$£¥]\s*(?=[-−–‒(])/, ""); // "$-5.00", "€(5.00)"
  const paren = /^\(\s*([^()]*?)\s*\)$/.exec(t);
  if (paren) { negative = true; t = paren[1]; }
  else if (/[()]/.test(t)) return null;
  if (MINUS.test(t)) { negative = true; t = t.slice(1).trim(); }
  if (TRAIL.test(t)) { negative = true; t = t.slice(0, -1).trim(); }
  if (/^\+/.test(t)) { positiveMark = true; t = t.slice(1).trim(); }
  if (!t || /[-−–‒+]/.test(t)) return null; // a second sign inside the figure
  if (negative && positiveMark) return null; // "+5 CR", "-5 DR": the signals disagree
  return { negative, core: t };
}

/** "-0.00" is not a thing: a zero keeps no sign. */
export const signed = (magnitude: string, negative: boolean): string => (negative && /[1-9]/.test(magnitude) ? `-${magnitude}` : magnitude);

const AMT = "(?:[€$£¥]\\s?)?\\d[\\d.,']*[.,]\\d{2}(?:\\s?[€$£])?";
const MARK = "(?:CR|CREDIT|REVERSAL)\\b\\.?";
const TWICE = new RegExp(`(^|\\s)(${AMT})\\s+\\2\\s*${MARK}\\s*$`, "i");
const SUFFIX = new RegExp(`(^|\\s)\\(?\\s*(${AMT})\\s*\\)?\\s*${MARK}\\s*$`, "i");
const BRACKET_OR_TRAIL = new RegExp(`(^|\\s)(?:\\(\\s*(${AMT})\\s*\\)|(${AMT})[-−])\\s*$`);
const LABELLED = new RegExp(`^(\\s*(?:(?:credit|CR)\\s*:?|(?![^\\d]*\\b(?:fee|charge|cost|kosten)\\b)[^\\d]*\\breversal\\b[^\\d]*?)\\s+)(${AMT})\\s*$`, "i");
const minus = (a: string) => `-${a.replace(/\s/g, "")}`;

/**
 * Rewrites every way a bill writes money back at the end of a line ("($12.50)", "12.50-", "12.50 CR", "12.50 CREDIT", "Reversal 12.50")
 * to a leading minus, the one form all the readers understand. "Credit card surcharge 2.00" and "Reversal fee 15.00" stay charges.
 */
export function normalizeSignMarkers(line: string): string {
  // Cheap gate first, so a hostile run of spaces never reaches the patterns below.
  const end = line.trimEnd();
  if (!(end.endsWith(")") || /[\d€$£][-−]$/.test(end) || /\bCR\b|credit|reversal/i.test(end)) || /\s{40}/.test(end)) return line;
  if (TWICE.test(line)) return line.replace(TWICE, (_m, pre: string, a: string) => `${pre}${minus(a)} ${minus(a)}`);
  if (SUFFIX.test(line)) return line.replace(SUFFIX, (_m, pre: string, a: string) => `${pre}${minus(a)}`);
  if (BRACKET_OR_TRAIL.test(line)) return line.replace(BRACKET_OR_TRAIL, (_m, pre: string, a?: string, b?: string) => `${pre}${minus(a ?? b!)}`);
  return line.replace(LABELLED, (_m, pre: string, a: string) => `${pre}${minus(a)}`);
}
