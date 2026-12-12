import { toMinor } from "../engine/minor";

/**
 * Figures found in free text (amounts, dates, codes, percentages), compared as exact values: amounts as integer minor units
 * and dates as ISO days, whatever the written form. A written figure can be ambiguous ("1.250", "03/04/2026"), so each token
 * yields every reading it could have; a draft figure is accepted when any reading is in the verified record.
 */
export type FigureKind = "amount" | "date" | "code" | "rate";
export interface Figure { kind: FigureKind; text: string; index: number; readings: string[]; /** For amounts: written as money (symbol, code or decimals) rather than as a plain count. */ money?: boolean }

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (w: string) => { const i = MONTHS.findIndex((m) => m === w.toLowerCase() || m.slice(0, 3) === w.toLowerCase().replace(/\.$/, "").slice(0, 3)); return i < 0 ? 0 : i + 1; };
const iso = (y: number, m: number, d: number): string | null => {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null;
};
const uniq = <T,>(xs: (T | null)[]): T[] => [...new Set(xs.filter((x): x is T => x !== null))];

const MON = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_RX = new RegExp(`(?<![\\d])(?:(\\d{4})-(\\d{2})-(\\d{2})|(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4})|(\\d{1,2})\\s+(${MON})\\.?,?\\s+(\\d{4})|(${MON})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4}))(?![\\d])`, "gi");

function dateFigures(s: string): Figure[] {
  const out: Figure[] = [];
  for (const m of s.matchAll(DATE_RX)) {
    const r: (string | null)[] = [];
    if (m[1]) r.push(iso(+m[1], +m[2], +m[3]));
    else if (m[4]) r.push(iso(+m[6], +m[5], +m[4]), iso(+m[6], +m[4], +m[5])); // day-first and month-first
    else if (m[7]) r.push(iso(+m[9], monthOf(m[8]), +m[7]));
    else r.push(iso(+m[12], monthOf(m[10]), +m[11]));
    out.push({ kind: "date", text: m[0], index: m.index ?? 0, readings: uniq(r) });
  }
  return out;
}

/** Every integer-minor reading of a written number ("1.234,56", "1,234.56", "1 234", "12.5", "1.250"). Empty when it is not a plain amount. */
export function amountReadings(token: string): string[] {
  const t = token.replace(/[\s'  ]/g, "");
  if (!/^\d[\d.,]*$/.test(t) || /[.,]$/.test(t)) return [];
  const minor = (plain: string) => { const v = toMinor(plain, "EUR"); return v.toString(); };
  const last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  if (last < 0) return [minor(t)];
  const after = t.length - last - 1, before = t.slice(0, last), sepChar = t[last];
  const groups = (t.split(sepChar).length - 1), other = sepChar === "." ? "," : ".";
  const digitsBefore = before.replace(/[.,]/g, "");
  if (after <= 2) return before.includes(sepChar) ? [] : [minor(`${digitsBefore}.${t.slice(last + 1)}`)];
  if (after === 3) {
    if (groups > 1 || before.includes(other)) return /^\d{1,3}$/.test(before.split(/[.,]/)[0] ?? "") ? [minor(`${digitsBefore}${t.slice(last + 1)}`)] : [];
    return [minor(`${digitsBefore}${t.slice(last + 1)}`), minor(`${digitsBefore}.${t.slice(last + 1)}`)]; // "1.250": 1250 or 1.25
  }
  return [];
}

const CUR = "(?:€|\\$|£|EUR|USD|GBP)";
const TRAIL = `(?:${CUR}\\b|€|£|\\$|euros?\\b|dollars?\\b|pounds?\\b)`;
const AMOUNT_RX = new RegExp(`(?<![\\w.,])(-?)(${CUR}\\s?)?(-?)(\\d{1,3}(?:[.,'\\u202f\\u00a0 ]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)(?![\\d])(\\s?${TRAIL})?(?!\\s?%)(\\s?[A-Za-z]{1,6}\\b)?`, "gu");

function amountFigures(s: string, all: boolean): Figure[] {
  const out: Figure[] = [];
  for (const m of s.matchAll(AMOUNT_RX)) {
    const cur = Boolean(m[2] || m[5]), tail = m[6], num = m[4], neg = Boolean(m[1] || m[3]);
    // "12.50 kWh" and "1.5 GB" are quantities: money only when a currency marker is on it.
    if (tail && !cur && !all) continue;
    const decimals = /[.,]\d{1,2}$/.test(num) && !/^\d{1,3}[.,]\d{3}$/.test(num);
    const readings = amountReadings(num).map((r) => (neg ? `-${r}` : r));
    if (!readings.length) continue;
    out.push({ kind: "amount", text: (tail ? m[0].slice(0, m[0].length - tail.length) : m[0]).trim(), index: m.index ?? 0, readings, money: cur || decimals });
  }
  return out;
}

const PERCENT_RX = /(?<![\d.,])(\d{1,3}(?:[.,]\d{1,3})?)\s?%/g;
function rateFigures(s: string): Figure[] {
  return [...s.matchAll(PERCENT_RX)].map((m) => ({ kind: "rate" as const, text: m[0], index: m.index ?? 0, readings: [String(Number(m[1].replace(",", ".")))] }));
}

// Reference codes: upper-case letters mixed with digits ("INV-2026-001", "NL91ABNA0417164300"), and statute references ("Art. 6:96 BW").
const CODE_RX = /(?<![A-Za-z0-9])(?=[A-Z0-9_./-]*\d)(?=[A-Z0-9_./-]*[A-Z])[A-Z0-9][A-Z0-9_./-]{3,}(?![A-Za-z0-9])/g;
const STATUTE_RX = /\b(?:art(?:icle|ikel|\.)?|§)\s*(\d+(?::\d+)?[a-z]?(?:\s?lid\s?\d+)?)/gi;
function codeFigures(s: string): Figure[] {
  const out: Figure[] = [];
  for (const m of s.matchAll(CODE_RX)) {
    const c = m[0].replace(/[.,;:]+$/, "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(c) || /^[A-Z]{3}$/.test(c)) continue;
    out.push({ kind: "code", text: c, index: m.index ?? 0, readings: [c.toUpperCase()] });
  }
  for (const m of s.matchAll(STATUTE_RX)) out.push({ kind: "code", text: m[0], index: m.index ?? 0, readings: [`ART ${m[1].toUpperCase().replace(/\s+/g, "")}`] });
  return out;
}

const blank = (s: string, figs: Figure[]) => { let r = s; for (const f of figs) r = r.slice(0, f.index) + " ".repeat(f.text.length) + r.slice(f.index + f.text.length); return r; };

/**
 * All figures in a text. Dates are taken out before amounts so "03.04.2026" is never read as 3.04 euro. `loose` also returns plain
 * integers and unit quantities as amounts: used on the verified record, where being generous is the safe direction.
 */
export function extractFigures(text: string, loose = false): Figure[] {
  const dates = dateFigures(text);
  const rest = blank(text, dates);
  const codes = codeFigures(rest);
  const rates = rateFigures(rest);
  const amounts = amountFigures(blank(blank(rest, codes.filter((c) => c.text.length === c.text.trim().length && c.readings[0].startsWith("ART") === false)), rates), loose)
    .filter((a) => loose || a.money);
  return [...dates, ...amounts, ...codes, ...rates].sort((a, b) => a.index - b.index);
}

/** Every amount written in a text, as integer minor units (strings), in every reading it could have. Used to ask "is this figure in the document at all?". */
export const amountsIn = (text: string): Set<string> => new Set(extractFigures(text, true).flatMap((f) => (f.kind === "amount" ? f.readings : [])));
/** True when the amount ("12.50") is written somewhere in the text. */
export const amountAppears = (text: string, amount: string): boolean => { const [r] = amountReadings(amount); return r !== undefined && amountsIn(text).has(r); };
