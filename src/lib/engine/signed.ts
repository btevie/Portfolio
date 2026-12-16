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
  const cr = /\s*\bCR\b\.?$|^\bCR\b\.?\s*/i, dr = /\s*\bDR\b\.?$|^\bDR\b\.?\s*/i;
  if (cr.test(t)) { negative = true; t = t.replace(cr, "").trim(); }
  else if (dr.test(t)) { positiveMark = true; t = t.replace(dr, "").trim(); }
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
