import { detectLocale, parseLocaleAmount, type NumberLocale } from "./locale";

/**
 * Number parsing that reads the separators from the whole document, so "1.234,56", "1,234.56" and "1'234.56" each mean one thing
 * across a bill and a lone "1.250" is judged by its neighbours instead of guessed. Pure; money stays a string for exact-cent math.
 */
const TOKEN = /(?<![\d.,'’])\d{1,3}(?:[.,'’   ]\d{3})*(?:[.,]\d{1,4})?(?![\d]|[.,]\d)|(?<![\d.,'’])\d+(?:[.,]\d{1,4})?(?![\d]|[.,]\d)/g;

export interface LocaleEvidence { locale: NumberLocale | undefined; eu: number; us: number; swiss: boolean }

/** Votes from every amount in the text: a figure with both separators is decisive, a trailing ",dd" or ".dd" is a vote. */
export function inferDocLocale(text: string, currency?: string): LocaleEvidence {
  let eu = 0, us = 0, swiss = false;
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0].replace(/[\s  ]/g, "");
    if (/['’]/.test(t)) { swiss = true; if (/,\d{1,2}$/.test(t)) eu += 2; else if (/\.\d{1,2}$/.test(t)) us += 2; continue; }
    const c = t.lastIndexOf(","), d = t.lastIndexOf(".");
    if (c >= 0 && d >= 0) { if (c > d) eu += 3; else us += 3; continue; }
    if (/^\d{1,3}(,\d{3})+$/.test(t) || /^\d{1,3}(\.\d{3})+$/.test(t)) { // thousands only: 1,234,567 or 1.234.567
      if ((t.match(/[.,]/g) ?? []).length > 1) { if (t.includes(",")) us++; else eu++; }
      continue;
    }
    if (/,\d{2}$/.test(t)) eu++; else if (/\.\d{2}$/.test(t)) us++;
  }
  const hint = detectLocale(text, currency);
  const locale: NumberLocale | undefined = eu > us ? "eu" : us > eu ? "us" : hint;
  return { locale, eu, us, swiss };
}

export interface DocAmount { value: string | null; locale: NumberLocale | undefined; /** True when a lone separator + three digits could be a group or a decimal and the document did not settle it. */ ambiguous: boolean }

const LONE_THREE = /^\s*[^\d]*\d{1,3}[.,]\d{3}\s*[^\d]*$/;

/** Parses one amount using the separators the rest of the document uses. */
export function parseDocAmount(raw: string, docText: string, currency?: string): DocAmount {
  const ev = inferDocLocale(docText, currency);
  const decided = ev.eu !== ev.us;
  return { value: parseLocaleAmount(raw, ev.locale), locale: ev.locale, ambiguous: LONE_THREE.test(raw) && !decided && !/['’]/.test(raw) };
}
