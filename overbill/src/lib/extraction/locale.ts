/**
 * Locale disambiguation for amounts and dates. Pure and deterministic.
 * "eu" = Dutch/European conventions (1.250,00 and day-first dates); "us" = 1,250.00; undefined = no evidence either way.
 */
export type NumberLocale = "eu" | "us";

const EU_WORDS = /\b(factuurdatum|vervaldatum|factuur(?:nummer|nr)?|btw|kvk|totaal|subtotaal|te\s+betalen|incl(?:usief)?\.?\s*btw|rechnung|mwst|nl\d{2}[a-z]{4}\d{4,})\b/i;

/** A Dutch or German company form on the bill. */
const EU_COMPANY = /\b(B\.?V\.?|N\.?V\.?|GmbH)(?![\p{L}\d])/u;

/** A Dutch/German bill term or company form: stronger evidence for day-first dates than a euro sign alone. */
export const hasEuWords = (text: string) => EU_WORDS.test(text) || EU_COMPANY.test(text);

/** Dutch/European evidence: the EUR currency or a Dutch/German bill term. */
export function detectLocale(text: string, currency?: string): NumberLocale | undefined {
  if (currency?.toUpperCase() === "EUR" || /€|\bEUR\b/.test(text) || EU_WORDS.test(text)) return "eu";
  if (/\bUSD\b|\$/.test(text)) return "us";
  return undefined;
}

/**
 * Which way this document writes its figures, judged from the figures themselves: "us" is 1,234.56 (and 1,23,456.78), "eu" is 1.234,56.
 * A bill in euros can be written either way, so this decides amounts only, never the order of a date. Undefined when the figures do
 * not say, or say both.
 */
export function detectNumberFormat(text: string): NumberLocale | undefined {
  // Dates ("01.11.2026") and longer dotted runs are not amounts.
  const t = text.replace(/\b\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\b/g, " ");
  const seen = (rx: RegExp) => (t.match(rx) ?? []).length;
  // Grouped figures with a decimal part settle it on their own.
  const dotBig = seen(/(?<![\d.,])\d{1,3}(?:,\d{2,3})+\.\d{1,2}(?![\d.,])/g), commaBig = seen(/(?<![\d.,])\d{1,3}(?:\.\d{3})+,\d{1,2}(?![\d.,])/g);
  if (dotBig || commaBig) return dotBig && commaBig ? undefined : dotBig ? "us" : "eu";
  const dot = seen(/(?<![\d.,])\d+\.\d{2}(?![\d.,%])/g), comma = seen(/(?<![\d.,])\d+,\d{2}(?![\d.,%])/g);
  return dot && !comma ? "us" : comma && !dot ? "eu" : undefined;
}

/** "1,23,456.78": the Indian grouping, in lakhs. */
const LAKH_GROUPS = /^\d{1,2}(,\d{2})+,\d{3}(\.\d+)?$/;

/**
 * "1.250,00" / "1,250.00" / "1 250,00" / "1'250.00" / "12,50" / "1.250" -> "1250.00" … or null when the shape is not a number.
 * A lone separator followed by exactly three digits ("1.250", "1,250") is a thousands group unless the locale says otherwise
 * or the integer part is "0" ("0,125" is never 125).
 */
export function parseLocaleAmount(raw: string, locale?: NumberLocale, bareDot: "group" | "decimal" = "group"): string | null {
  const s = raw.replace(/[€$£¥]|[A-Za-z]{3}\b/g, "").replace(/[\s   ']/g, "");
  if (!s || !/^\d[\d.,]*$/.test(s) || /[.,]$/.test(s)) return null;
  if (LAKH_GROUPS.test(s)) { const plain = s.replace(/,/g, ""); return /^\d{1,12}(\.\d+)?$/.test(plain) ? plain : null; }
  const commas = (s.match(/,/g) ?? []).length, dots = (s.match(/\./g) ?? []).length;
  const grouped = (sep: string) => new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(s);
  let out: string;
  if (commas && dots) {
    const decimalIsComma = s.lastIndexOf(",") > s.lastIndexOf(".");
    const thousand = decimalIsComma ? "." : ",";
    const [intPart, frac] = s.split(decimalIsComma ? "," : ".");
    if ((decimalIsComma ? commas : dots) !== 1 || !new RegExp(`^\\d{1,3}(\\${thousand}\\d{3})+$`).test(intPart)) return null;
    out = `${intPart.split(thousand).join("")}.${frac}`;
  } else if (commas || dots) {
    const sep = commas ? "," : ".", n = commas || dots;
    const [head, tail] = [s.slice(0, s.lastIndexOf(sep)), s.slice(s.lastIndexOf(sep) + 1)];
    if (n > 1) { if (!grouped(sep)) return null; out = s.split(sep).join(""); }
    else if (tail.length === 3 && /^[1-9]\d{0,2}$/.test(head)) {
      // Ambiguous: thousands group or three decimals. The locale decides; with none, a comma always groups and a dot groups unless `bareDot` says it is a decimal (strict "Key: value" fields and CSV).
      const decimalHere = locale === "eu" ? sep === "," : locale === "us" ? sep === "." : sep === "." && bareDot === "decimal";
      out = decimalHere ? `${head}.${tail}` : `${head}${tail}`;
    } else out = `${head}.${tail}`;
  } else out = s;
  return /^\d{1,12}(\.\d+)?$/.test(out) ? out : null;
}

/** Day-first (European) numeric date -> ISO, or null. Only valid calendar dates are returned. */
export function dayFirstToIso(v: string): string | null {
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v.trim());
  if (!m) return null;
  const d = +m[1], mo = +m[2], y = +m[3];
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return mo >= 1 && mo <= 12 && d >= 1 && !Number.isNaN(t.getTime()) && t.getUTCDate() === d ? iso : null;
}
