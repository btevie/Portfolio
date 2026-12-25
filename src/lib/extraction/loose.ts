import { normalizeSignMarkers } from "../engine/signed";
import { clipLines } from "./limits";
import { denoiseLine, joinWrappedLines } from "./line-repair";
import { D } from "../audit/money";
import { ORDINAL_NOUN, parseISO } from "../audit/normalize";
import { isCurrency } from "../currencies";
import { cleanText } from "./sanitize";
import { CURRENT_CHARGES, EARLIER, PAGE_CARRY, PAID } from "./carry-forward";
import { detectLocale, detectNumberFormat, parseLocaleAmount, type NumberLocale, hasEuWords } from "./locale";
import { MAX_DESC_CHARS, MAX_LINES, MAX_VENDOR_CHARS } from "./types";

/**
 * A forgiving reader for pasted text that is not in Overbill's own `a | b | c | d` format: receipts, emailed bills, notes to
 * yourself, bills in Dutch or German, tab-separated tables. It only *proposes* figures: every field it fills in is shown to
 * the user for confirmation, and `notes` says what was assumed.
 */

export interface LooseLine { description: string; quantity: string; unitPrice: string; total: string; kind: "item" | "fee"; taxRate?: string }
export interface LooseRead {
  vendorName?: string; number?: string; date?: string; dueDate?: string; currency?: string; taxRate?: string;
  lines: LooseLine[]; subtotal?: string; discounts?: string; taxAmount?: string; total?: string;
  /** Dates that could be day-first or month-first. */
  ambiguousDate: boolean;
  /** True when no line items were found and a single "total" line was made from the stated total. */
  totalOnly: boolean;
  /** True when the lines are a numbered list with signed rows (adjustments, payments), so the total may be below zero. */
  signedRows?: boolean; carriedDue?: string;
  notes: string[];
}

/** One amount: optional symbol, digits with optional thousands groups, optional 1–2 decimals. */
const MONEY = /(?:[€$£¥]\s?)?\d+(?:[.,'’  ]\d{3})*(?:[.,]\d{1,2})?(?:\s?[€$£])?/g;
/** Same, but a plain space also groups thousands ("1 250,00"). Only used where that is unambiguous (total lines) or when it is what makes the bill add up. */
const MONEY_SPACED = /(?:[€$£¥]\s?)?\d+(?:[.,'’   ]\d{3})*(?:[.,]\d{1,2})?(?:\s?[€$£])?/g;
/** A rate named on an item line, "(9% BTW)" or "(BTW 9%)". The line is a charge, not a tax figure. */
export const RATE_MARK = /\(\s*(?:(?:btw|vat|mwst)\s*(\d{1,2}(?:[.,]\d+)?)\s?%|(\d{1,2}(?:[.,]\d+)?)\s?%\s*(?:btw|vat|mwst))\s*\)/i;
export const markedRate = (s: string): string | undefined => { const m = RATE_MARK.exec(s); return (m?.[1] ?? m?.[2])?.replace(",", "."); };
const PERCENT = /\d+(?:[.,]\d+)?\s?%/g;
const SYMBOL_CODE: Record<string, string> = { "€": "EUR", "$": "USD", "£": "GBP" };

const MONTHS: Record<string, number> = {
  jan: 1, januari: 1, januar: 1, feb: 2, februari: 2, februar: 2, mar: 3, mrt: 3, maart: 3, mär: 3, märz: 3, march: 3, apr: 4, april: 4,
  may: 5, mei: 5, mai: 5, jun: 6, juni: 6, jul: 7, juli: 7, aug: 8, augustus: 8, sep: 9, sept: 9, september: 9, oct: 10, okt: 10, oktober: 10, october: 10,
  nov: 11, november: 11, dec: 12, dez: 12, december: 12, dezember: 12,
};
const MONTH_RX = "(" + Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|") + ")";
const DATE_PATTERNS: { rx: RegExp; read: (m: RegExpExecArray) => { y: number; m: number; d: number; ambiguous?: boolean } | null }[] = [
  { rx: /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g, read: (m) => ({ y: +m[1], m: +m[2], d: +m[3] }) },
  { rx: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[ -]${MONTH_RX}\\.?,?[ -](\\d{4})\\b`, "gi"), read: (m) => ({ y: +m[3], m: MONTHS[m[2].toLowerCase()], d: +m[1] }) },
  { rx: new RegExp(`\\b${MONTH_RX}\\.?\\s(\\d{1,2})(?:st|nd|rd|th)?,?\\s(\\d{4})\\b`, "gi"), read: (m) => ({ y: +m[3], m: MONTHS[m[1].toLowerCase()], d: +m[2] }) },
  {
    rx: /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/g,
    read: (m) => {
      const a = +m[1], b = +m[2], y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      if (a > 12 && b <= 12) return { y, m: b, d: a };
      if (b > 12 && a <= 12) return { y, m: a, d: b };
      if (a === b) return { y, m: a, d: b };
      return { y, m: b, d: a, ambiguous: true }; // day-first, as written in most of the world; the user confirms
    },
  },
];
const isoOf = (y: number, m: number, d: number) => {
  const v = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return parseISO(v) !== null ? v : null;
};

/** "1.234,56" / "1,234.56" / "1 234,56" / "12,50" / "€ 12" -> "1234.56" … or null. `locale` settles "1.250" (EU: 1250) against "1,250" (US: 1250) and "0,125". */
export function looseAmount(raw: string, locale?: NumberLocale): string | null {
  const v = parseLocaleAmount(raw, locale);
  return v !== null && /^\d{1,12}(\.\d{1,2})?$/.test(v) ? v : null;
}

const money = (line: string, locale?: NumberLocale, spaced = false): { text: string; value: string; hasDecimals: boolean; hasSymbol: boolean; index: number }[] => {
  const out: { text: string; value: string; hasDecimals: boolean; hasSymbol: boolean; index: number }[] = [];
  for (const m of line.matchAll(spaced ? MONEY_SPACED : MONEY)) {
    const value = looseAmount(m[0], locale);
    if (value === null) continue;
    out.push({ text: m[0], value, hasDecimals: /[.,]\d{1,2}(?!\d)/.test(m[0].replace(/\s?[€$£]$/, "")) && value.includes("."), hasSymbol: /[€$£¥]/.test(m[0]), index: m.index ?? 0 });
  }
  return out;
};

const SUBTOTAL = /\b(sub[\s-]?total|subtotaal|zwischensumme|net(?:to)?(?!\s+(?:[àa]\s+payer|te\s+betalen|(?:7|10|14|15|21|30|45|60|90)(?![\d.,])))|nettobetrag|(?:base\s+)?imponib(?:ile|le)|total\s+h\.?t|montant\s+h\.?t|excl\.?\s*(?:vat|btw|tax|mwst))\b/i;
const DISCOUNT = /\b(discount|korting|verrekening|rabatt|promo(?:tion)?|coupon|voucher|insurance\s+(?:adjust\w*|paid|payment)|plan\s+(?:paid|discount)|contractual\s+adjust\w*|network\s+(?:discount|savings)|adjustments?)\b/i;
const TAX = /\b(vat|btw|tax|mwst|ust|iva|gst|tva)\b/i;
const TOTAL = /\b(patient\s+(?:balance|responsibility|owes)|(?:amount|balance)\s+you\s+owe|you\s+owe|new\s+balance|statement\s+balance|pay\s+this\s+amount|grand\s+total|total\s+(?:due|amount|to\s+pay|payable|incl\.?\w*)|amount\s+(?:due|payable)|please\s+pay|balance\s+due|totaal(?:\s+te\s+betalen)?|totale(?:\s+da\s+pagare)?|net\s+[àa]\s+payer|importe\s+total|te\s+betalen|gesamt(?:betrag)?|summe|total|due)\b/i;
const FEE = /\b(tip|gratuity|fooi|fee|fees|surcharge|admin|administration|late|delivery|shipping|postage|handling|service\s+charge|toeslag|kosten|gebühr|booking)\b/i;
/** Dates after these words say when the service was, never when the bill was written or is due. */
const SERVICE_SPAN = /\b(?:(?:billing|service|usage)\s+(?:period|dates?)|statement\s+period|dates?\s+of\s+service|period\s+of\s+service|factuurperiode|verbruiksperiode|leveringsperiode|abrechnungszeitraum)\b/i;
const NOISE = /([\w.+-]@[\w-]|https?:|www\.|\biban\b|\bkvk\b|\bbtw[-\s]?nr|\bvat\s*(?:id|no|number|reg)|\btel\b|\bphone\b|\bfax\b|\bpage\s+\d|\bkvk\b|\bswift\b|\bbic\b)/i;
/** A VAT registration number ("BTW-nr NL8123.45.678.B01") is not a tax amount. Only the label and its number are cut, so anything else on the line is still read. */
const VAT_ID = /\b(?:btw|vat|tax|mwst|ust)[-\s]?(?:id[-\s]?)?(?:nr|id|no|number|nummer|reg(?:istration)?(?:\s(?:nr|no|number))?)\b\.?\s?[:#]?\s{0,4}(?:[A-Z]{2}\s?)?\d(?:[A-Z0-9.\-]|\s(?=\d{2})){5,}/gi;
const ADVANCE = /\b(voorschot|deposit|acompte|anticipo)\b/i;
/** A minus written against the figure ("-5.00", "-€5", "€-5"). A dash followed by a space only separates a name from its price. */
const NEGATIVE = /(?:^|\s|[€$£])[-−](?=[€$£]?\d)[€$£]?[\d.,]+(?:\s?[€$£])?\s*$/;
/** How the bill was settled (cash, card, direct debit): never a charge. */
const TENDER = /^(?:cash|change|contant|wisselgeld|pinnen|pin|visa|master\s?card|maestro|amex|v\s?pay|card(?:\s+payment)?|tendered)\b[\s*x•#:.\d-]*(?:(?:EUR|GBP|USD)\s*)?[€$£]?\s*[\d.,]*$|\b(?:paid\s+(?:by|with|in)|betaald\s+(?:met|per)|be\s+collected|afgeschreven)\b/i;
/** A levy that is a charge of its own, not the VAT on the bill. */
const LEVY = /\b(?:city|tourist)\s+tax\b/i;
/** Money off written after the figure or in brackets: "10.00-", "(10.00)". */
const BRACKETED = /\(\s*[€$£]?\s?\d[\d.,]*\s*\)\s*$|\d[.,]\d{2}-\s*$/;
/** Figures about the bill rather than on it: savings, points, tip suggestions, page carry-overs and opening hours. */
const SUMMARY = /\b(you(?:'ve)?\s+saved|(?:total|your)\s+savings?|u\s+bespaart|suggested\s+(?:tip|gratuity)|points\s+(?:balance|earned)|(?:carried|brought)\s+forward|(?:mon|tue|wed|thu|fri|sat|sun)\s*[-–]\s*(?:mon|tue|wed|thu|fri|sat|sun)|opening\s+hours)\b/i;
/** "Reference 2026-03-UNIT4" is an identifier, unless a price with cents follows. */
const REFERENCE = /^(?:reference|ref|policy|account|customer(?:\s+(?:no|number))?)\b(?!.*\d[.,]\d{2}(?!\d))/i;
/** Indian grouping, "1,25,000.00". */
const LAKH = /(?<![\d.,])\d{1,2}(?:,\d{2})+,\d{3}(?![\d,])/g;
/** An amount with a letter where a digit belongs ("11,S0", "4.562,3l"): scans and retyping swap these. Only figures with cents are touched. */
const SMUDGED = /(?<![A-Za-z\d])\d[\dOolSB]*(?:[.,][\dOolSB]{3})*[.,][\dOolSB]{2}(?![A-Za-z\d])/g;
const DIGIT_FOR: Record<string, string> = { O: "0", o: "0", l: "1", S: "5", B: "8" };
const unsmudge = (l: string) => l.replace(SMUDGED, (n) => n.replace(/[OolSB]/g, (c) => DIGIT_FOR[c]));
const CHATTER = /^(?:hey|hi|hello|dear|thanks?|thank you|cheers|regards|fyi|here(?:'|’)?s|please|can you|could you)\b/i;
const AFTER_FILLER = /^(?:(?:this|that|last|next|per)\s+(?:month|week|year|quarter)\s*)?(?:(?:for|on|the|a|an|to|of|my|our|their|his|her)\s+)+/i;
const FILLER = /^(?:(?:and|plus|also|then|another|they|charged|me|i|paid|got|a|an|the|for|of|was|is)\s+)+/i;

/** "1. …", "2) …", or a row number in front of a billing code ("3  85025 …", "6  ADJ …"). A bare "2 Coffee" stays a quantity. */
const NUMBERED = /^(\d{1,2})(?:[.)]\s*|\s+(?=(?:\d{5}|[A-Z]\d{4}|CPT|HCPCS|ADJ|INS|PMT)\b))(?=\S)/;
/** Once such a list has started, the next number alone is enough: a row of money off has no billing code. */
const ROW_NO = /^(\d{1,2})(?:[.)]\s*|\s+)(?=\S)/;
/** A billing code right after the row number. Without one, money off in a numbered list is a discount or credit, not a service row. */
const CODED = /^(?:CPT|HCPCS)\b|^(?:\d{5}|[A-Z]\d{4})\b/;
const BELOW_ZERO = /(?:[-−]\s?[€$£]?|[€$£]\s?[-−])\s?\d[\d.,]*\s*(?:[€$£])?\s*$/;
/** The amount columns at the end of a row, each with decimals: unit price and line total, either one signed. */
const COLUMNS = /(?:(?:^|\s+)[-−]?[€$£]?\s?[-−]?\d[\d.,]*[.,]\d{2}\s?[€$£]?)+\s*$/;

/**
 * The rows of a numbered charge list that carries money off as its own rows, keyed by line position. Only a run counting 1, 2, 3… with at
 * least one negative row counts, so ordinary bills are read as before.
 */
function signedRows(lines: string[]): Set<number> {
  const found: { at: number; negative: boolean; coded: boolean }[] = [];
  let next = 1;
  lines.forEach((l, at) => {
    const m = (found.length ? ROW_NO : NUMBERED).exec(l);
    if (!m || +m[1] !== next || !COLUMNS.test(l)) return;
    next++;
    found.push({ at, negative: BELOW_ZERO.test(l), coded: CODED.test(l.slice(m[0].length)) });
  });
  return new Set(found.some((f) => f.negative) && found.some((f) => f.coded) ? found.map((f) => f.at) : []);
}

/** One row of such a list. The billing code stays in the description; the sign stays on the figures. */
function signedRow(row: string, locale: NumberLocale | undefined): LooseLine | null {
  const body = row.replace(ROW_NO, "");
  const columns = COLUMNS.exec(body);
  const values = columns ? money(columns[0], locale).map((a) => a.value) : [];
  if (!columns || !values.length) return null;
  const negative = BELOW_ZERO.test(body);
  let label = body.slice(0, columns.index), quantity = "1";
  const total = values[values.length - 1], unit = values.length > 1 ? values[values.length - 2] : total;
  const qty = /\s(\d{1,3})\s*$/.exec(label);
  if (qty && near(D(qty[1]).times(unit).toFixed(2), total)) { quantity = qty[1]; label = label.slice(0, qty.index); }
  const signedOf = (v: string) => (negative && D(v).gt(0) ? `-${v}` : v);
  const description = trimDesc(label) || "Item";
  return { description, quantity, unitPrice: signedOf(quantity === "1" ? total : unit), total: signedOf(total), kind: FEE.test(description) ? "fee" : "item" };
}

const titleCase = (s: string) => (s === s.toLowerCase() ? s.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : s);
const trimDesc = (s: string) => cleanText(s.replace(/^[\s\-–—:.,;|*•·]+|[\s\-–—:.,;|*•·]+$/g, "").replace(/\s{2,}/g, " "), MAX_DESC_CHARS);
const unitOf = (total: string, qty: string) => {
  const q = D(qty);
  if (q.lte(0)) return total;
  const s = D(total).div(q).toDecimalPlaces(6).toFixed();
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, ".00").replace(/\.(\d)$/, ".$10") : `${s}.00`;
};
const near = (a: string, b: string) => D(a).minus(D(b)).abs().lte("0.02");

/**
 * A space can group thousands ("1 250,00") or separate a quantity from a price ("Dakwerk 1 250,00"). Read the bill the cautious way first;
 * only when the lines do not add up to the stated total, and reading space-grouped amounts as one number makes them do so, use that reading.
 */
/** "1.", "2)", "#3" or a zero-padded "04" in front of a row. "3. Quartal" and "12. Mai" are not row numbers. */
const ROW_MARK = /^(?:#?(\d{1,3})[.)]|(0\d))\s+(?=\S)/;
/** Row numbers are dropped only when they read as a numbering (two or more, rising), so they are never taken for a quantity or an amount. */
function unnumber(lines: string[]): string[] {
  const at = lines.map((l) => (ORDINAL_NOUN.test(l) || new RegExp(`^\\d{1,2}[.)]\\s+${MONTH_RX}\\b`, "i").test(l) ? null : ROW_MARK.exec(l)));
  const numbers = at.flatMap((m) => (m ? [Number(m[1] ?? m[2])] : []));
  if (numbers.length < 2 || numbers.some((n, i) => i > 0 && n <= numbers[i - 1])) return lines;
  return lines.map((l, i) => (at[i] ? l.slice(at[i]![0].length) : l));
}
/** Hong Kong dollars are written "HK$398", "HKD 398" or "398 HKD": read as dollars, with the currency taken from the whole text. */
const hkd = (l: string) => l.replace(/\bHK\$/g, "$").replace(/\bHKD\s?(?=[-−]?\$?\d)/g, "$").replace(/(\d)\s?HKD\b/g, "$1");
/** A credit written in front of its figure, "CR 25.00". Only a figure with cents, so a reference such as "CR 2041" is left alone. */
const PREFIX_CR = /(^|\s)CR\s*(?=[€$£]?\d[\d,.]*[.,]\d{2}(?!\d))/g;
/** A minus on a figure at the start of the row, with the name after it. */
const LEADING_NEG = /^[€$£]?[-−][€$£]?\d[\d,]*[.,]\d{2}\s+\p{L}/u;

export function looseRead(rawText: string, preferred?: string): LooseRead {
  const text = clipLines(rawText);
  const plain = looseReadPass(text, preferred, false);
  if (!/\d \d{3}(?!\d)/.test(text) || balances(plain)) return plain;
  const spaced = looseReadPass(text, preferred, true);
  return balances(spaced) ? spaced : plain;
}

/** Do the lines (less discounts, plus tax unless the prices already include it) reach the stated total? */
function balances(r: Pick<LooseRead, "lines" | "discounts" | "taxAmount" | "total" | "totalOnly">): boolean {
  if (!r.total || !r.lines.length || r.totalOnly) return false;
  const lines = r.lines.reduce((a, l) => a.plus(D(l.total)), D(0)).minus(D(r.discounts ?? 0));
  const total = D(r.total);
  return lines.minus(total).abs().lte("0.02") || lines.plus(D(r.taxAmount ?? 0)).minus(total).abs().lte("0.02");
}

function looseReadPass(text: string, preferred: string | undefined, spaced: boolean): LooseRead {
  const notes: string[] = [];
  const cleaned = text.split(/\r?\n/).map((l) => l.replace(/ /g, " ").trim()).map((l) => normalizeSignMarkers(hkd(denoiseLine(unsmudge(l).replace(LAKH, (n) => n.replaceAll(",", "")))).replace(PREFIX_CR, "$1-").trim())).filter(Boolean).slice(0, 600);
  // A numbered list with money off keeps its numbers until `signedRows` has read them: they are how the list is recognised.
  const wrapped = joinWrappedLines(signedRows(cleaned).size ? cleaned : unnumber(cleaned));
  const rawLines = wrapped.lines;
  if (wrapped.joined) notes.push(`${wrapped.joined} wrapped line${wrapped.joined === 1 ? " was" : "s were"} joined with the figures below. Check the descriptions.`);

  // ---- locale: Dutch/European evidence makes 1.250,00 and 04-05-2026 unambiguous (day-first); otherwise stay cautious ----
  const locale = detectLocale(text, /\b(EUR|USD|GBP)\b/.exec(text.toUpperCase())?.[1] ?? (/€/.test(text) ? "EUR" : undefined));
  const euDates = locale === "eu";
  // How the figures are written is read off the figures; the currency and language only decide when they do not say.
  const figures = detectNumberFormat(text) ?? locale;

  // A letter standing where a digit belongs was repaired: say which, never silently.
  // One warning per misread figure: the same text copied or repeated is one thing to check, with the number of places it sits.
  const smudged = new Map<string, Set<string>>();
  for (const l of text.split(/\r?\n/)) for (const n of l.match(SMUDGED) ?? []) if (unsmudge(n) !== n) smudged.set(n, (smudged.get(n) ?? new Set<string>()).add(l.trim().replace(/\s+/g, " ")));
  for (const [n, spans] of [...smudged].slice(0, 5)) notes.push(`A character that looks like a digit was read as one: "${n}" as "${unsmudge(n)}". ${spans.size > 1 ? `It appears on ${spans.size} different lines. ` : ""}Check it against the original.`);

  // ---- dates ----
  let ambiguousDate = false;
  let monthFirst = false;
  const dates: { iso: string; role: "due" | "invoice" | "period" | "none"; ambiguous: boolean }[] = [];
  const scrub = (line: string) => {
    let rest = line;
    for (const p of DATE_PATTERNS) {
      p.rx.lastIndex = 0;
      rest = rest.replace(p.rx, (...args) => {
        const m = args.slice(0, -2) as unknown as RegExpExecArray;
        const offset = args[args.length - 2] as number;
        let r = p.read(m);
        // Dutch/European bill: "04-05-2026" is 4 May, never 5 April, and is not a question for the user.
        // With only a euro sign to go on, a slash date is read day-first and still asked about.
        if (r?.ambiguous && euDates) r = { ...r, ambiguous: !hasEuWords(text) && m[0].includes("/") };
        // A dollar bill with 03/11/2026 is far more likely March 11 than 3 November: read it month-first, and still ask.
        else if (r?.ambiguous && locale === "us") { monthFirst = true; r = { ...r, m: r.d, d: r.m }; }
        const iso = r ? isoOf(r.y, r.m, r.d) : null;
        if (!iso) return " ";
        // The label belongs to the date right after it: look only at the words just before this date.
        const before = line.slice(Math.max(0, offset - 26), offset);
        const role = /((?<!past\s)(?<!over)due(?:\s*date)?|verval\w*|pay\s*by|payable\s+by|fällig\w*|zahlbar\s+bis|betalen\s+v[oó]{2}r|betaal\s*(?:v[oó]{2}r|uiterlijk)|uiterlijk)(?:\s+(?:on|by))?\W*$/i.test(before) ? "due" : SERVICE_SPAN.test(line.slice(0, offset)) ? "period" : /(date|datum|issued|invoice|factuur|receipt|bon|rechnung)\W*$/i.test(before) ? "invoice" : "none";
        dates.push({ iso, role, ambiguous: Boolean(r?.ambiguous) });
        return " ";
      });
    }
    return rest;
  };

  // ---- currency ----
  let currency: string | undefined;
  const code = /\b(EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN|CZK|AUD|CAD|NZD|JPY|INR|HKD)\b/.exec(text.toUpperCase())?.[1] ?? (/HK\$/.test(text) ? "HKD" : undefined);
  const symbol = /[€$£]/.exec(text)?.[0];
  if (code && isCurrency(code)) currency = code;
  else if (symbol) currency = SYMBOL_CODE[symbol];
  else if (/\b(euro|eur)\b/i.test(text)) currency = "EUR";

  const lines: LooseLine[] = [];
  // Lines priced in bare whole numbers ("materials 30"): used only if they turn out to add up to the total.
  const bare: LooseLine[] = [];
  const totals: { value: string; prio: number }[] = [];
  let subtotal: string | undefined, taxRate: string | undefined;
  // Several discounts add up; a "total discount" line settles it.
  const discountLines: string[] = [];
  let discountTotalLine: string | undefined;
  // A balance or payment restated in a page header or footer is one amount, so identical rows are counted once, unless only counting each makes the bill add up.
  const earlierRows: { text: string; value: string }[] = [], paidRows: { text: string; value: string }[] = [];
  const subtotals: string[] = [];
  let currentCharges: string | undefined;
  // One BTW line per rate (9% and 21% on the same receipt) add up; a repeated line for the same rate is the same tax, and a "Totaal BTW" line settles it.
  const taxByRate = new Map<string, string>();
  let taxTotalLine: string | undefined;
  let number: string | undefined, vendorName: string | undefined;
  let usedQtyPrefix = false;
  // A labelled invoice number beats an account or payment reference printed higher up.
  const labelled = /\b(?:invoice|inv)\s*(?:no\.?|number|#)?\s*[:#.]?[ \t]*(INV[-/]?[A-Z0-9][A-Z0-9\-/_.]{1,26}\d)\b/i.exec(text)?.[1] ?? /\binvoice\s*(?:no\.?|number|#)[ \t]*[:#.]?[ \t]*([A-Z0-9][A-Z0-9\-/_]{1,29})/i.exec(text)?.[1];
  if (labelled && /\d/.test(labelled) && !/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(labelled)) number = labelled;

  const signedAt = signedRows(rawLines);
  for (const [at, source] of rawLines.entries()) {
    // "Waarvan (9% BTW)" and "Over (9% BTW)" are tax breakdown rows, so their mark stays.
    const own = /^\s*(?:waarvan|over|incl)/i.test(source) ? undefined : markedRate(source);
    const raw = own ? source.replace(RATE_MARK, " ") : source;
    const noPercent = raw.replace(VAT_ID, " ").replace(PERCENT, (p) => { if (!taxRate && TAX.test(raw)) taxRate = looseAmount(p.replace("%", "").trim(), figures) ?? undefined; return " "; });
    const line = scrub(noPercent).replace(/\s{2,}/g, "  ").trim();

    if (signedAt.has(at)) {
      const row = signedRow(line.trim(), figures);
      if (row) { lines.push(row); continue; }
    }

    // invoice number
    if (!number) {
      const m = /\b(?:invoice|inv|factuur|rechnungs?|receipt|bill|order|ref(?:erence)?|bon|facture|factura|fattura|statement(?=\s*(?:no\b|nr\b|number|#)))\s*(?:n[°º.]|no\.?|nr\.?|number|nummer|#)?\s*[:#.]?\s*([A-Z0-9][A-Z0-9\-/_.]{1,30})/i.exec(raw) ?? /(?:#|\bno\.?\s|\bnr\.?\s)\s*([A-Z0-9][\w\-/]{2,30})/i.exec(raw);
      if (m && /\d/.test(m[1]) && !/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(m[1])) number = m[1].replace(/[.,;]+$/, "");
    }
    // vendor named in a sentence
    if (!vendorName) {
      const m = /\b(?:bill|invoice|receipt|statement|charge|email)\s+from\s+([^\n,.;:!?]{2,60})/i.exec(raw) ?? /^(?:from|vendor|supplier|merchant|seller)\s*[:\-]\s*(.{2,60})$/i.exec(raw);
      if (m) vendorName = trimDesc(m[1]);
    }

    const amounts = money(line, figures, true); // a total line has no quantity column, so a space can only group thousands
    if (!EARLIER.test(line) && (SUMMARY.test(line) || PAGE_CARRY.test(line))) continue;
    if (CURRENT_CHARGES.test(line)) { if (amounts.length) currentCharges = amounts.at(-1)!.value; continue; }
    // After the total, a gift card or voucher figure is how it was paid; before it, it can be something bought.
    if (TENDER.test(line) || (totals.length && /^(?:gift\s?card|voucher|cadeaubon)\b/i.test(line)) || REFERENCE.test(line)) continue;
    const last = amounts.at(-1)?.value;
    if (last && (EARLIER.test(line) || PAID.test(line) || (ADVANCE.test(line) && NEGATIVE.test(line)))) {
      (EARLIER.test(line) ? earlierRows : paidRows).push({ text: source.replace(/\s+/g, " ").toLowerCase(), value: last });
      continue;
    }
    const keyword = SUBTOTAL.test(line) ? "sub" : DISCOUNT.test(line) ? "disc" : TOTAL.test(line) && (/incl|total/i.test(line) || !TAX.test(line)) && !/\btotal\s+(?:vat|tax|btw)\b/i.test(line) ? "total" : TAX.test(line) && !LEVY.test(line) ? "tax" : null;
    if (keyword && amounts.length) {
      let v = amounts[amounts.length - 1].value;
      // A VAT summary row, "20,00  4,20  24,20" (net, tax, gross): the tax is the smaller of the two that make the third.
      if (keyword === "tax" && amounts.length >= 3) {
        const [a, b, c] = amounts.slice(-3).map((x) => x.value);
        if (near(D(a).plus(b).toFixed(2), c)) v = D(a).lt(b) ? a : b;
      }
      if (keyword === "sub") { subtotal = v; subtotals.push(v); }
      else if (keyword === "disc") {
        if (/\btotaa?l\b/i.test(line)) discountTotalLine = v;
        else discountLines.push(v);
      }
      else if (keyword === "tax") {
        if (/\btotaa?l\s+(?:vat|tax|btw)\b/i.test(line)) taxTotalLine = v;
        else taxByRate.set(/(\d+(?:[.,]\d+)?)\s?%/.exec(raw)?.[1] ?? `n${taxByRate.size}`, v);
      }
      else if (/[1-9]/.test(v)) totals.push({ value: signedAt.size && BELOW_ZERO.test(line) ? `-${v}` : v, prio: /grand|due|payable|te betalen|balance|amount|patient|owe/i.test(line) ? 2 : 1 });
      continue;
    }
    if (keyword) continue;
    if (NOISE.test(line) || !amounts.length) continue;
    // Any other negative line is money off, never a charge.
    if (NEGATIVE.test(line) || BRACKETED.test(line) || LEADING_NEG.test(line)) { discountLines.push(amounts.at(-1)!.value); continue; }

    // ---- a line item ----
    let desc = line;
    let qty: string | undefined;
    const prefix = /^(\d+(?:[.,]\d+)?)\s*[x×]\s+/i.exec(desc) ?? (/^(?:\d{5}|[A-Z]\d{4})\b/.test(desc) ? null : /^(\d{1,3})\s+(?=\p{L})/u.exec(desc));
    if (prefix && looseAmount(prefix[1], figures)) { qty = looseAmount(prefix[1], figures)!; desc = desc.slice(prefix[0].length); }
    const suffixQty = /\s[x×]\s*(\d+(?:[.,]\d+)?)\b(?!\s*[.,]\d)/i.exec(desc);
    // Numbers inside a worded remark, "(annual, 1 Apr - 31 Mar)", are part of the description, not prices.
    const unbracketed = desc.replace(/\([^()]*\p{L}{3}[^()]*\)/gu, (x) => (/\d[.,]\d{2}/.test(x) ? x : "_".repeat(x.length)))
      .replace(/(?<![\d.,])\d+(?=(?:Mbps|Gbps|M|G)\b)/g, (x) => "_".repeat(x.length)); // "1000M", "5G": a speed in the name, not a figure
    const found = money(unbracketed, figures, spaced);
    // Integers with no symbol and no decimals are quantities, ids or years, unless they sit in a column of numbers.
    const priced = found.filter((a) => a.hasDecimals || a.hasSymbol);
    if (!priced.length && found.length < 3) {
      const m = /^(.*\p{L}{3}.*?)\s+(\d{1,6})$/u.exec(desc.trim());
      if (m) bare.push({ description: trimDesc(m[1]), quantity: "1", unitPrice: `${m[2]}.00`, total: `${m[2]}.00`, kind: FEE.test(m[1]) ? "fee" : "item" });
      continue;
    }
    const nums = priced.length >= 1 && found.length < 3 ? priced : found;
    const firstAt = Math.min(...nums.map((a) => a.index));
    let label = desc.slice(0, firstAt);
    if (!trimDesc(label)) label = desc.slice(nums[nums.length - 1].index + nums[nums.length - 1].text.length) || desc.replace(MONEY, " ");
    label = label.replace(/\s[x×=]\s*$/i, "");
    let total: string, quantity = qty ?? "1", unit: string | undefined;
    const vals = nums.map((a) => a.value);
    // "3 x 10,00  80,00" in the middle of a line: the x names quantity and price, so a total that disagrees must stay visible.
    const [qAt, pAt] = nums.slice(-3);
    const written = nums.length >= 3 && /^\s*[x×]\s*$/i.test(desc.slice(qAt.index + qAt.text.length, pAt.index));
    if (written) {
      [quantity, unit, total] = vals.slice(-3);
      label = desc.slice(0, qAt.index);
    } else if (vals.length >= 3 && near(D(vals[vals.length - 3]).times(vals[vals.length - 2]).toFixed(2), vals[vals.length - 1])) {
      quantity = vals[vals.length - 3]; unit = vals[vals.length - 2]; total = vals[vals.length - 1];
    } else if (vals.length === 2 && qty && near(D(qty).times(vals[0]).toFixed(2), vals[1])) {
      unit = vals[0]; total = vals[1];
    } else if (vals.length === 2 && !qty && D(vals[0]).gt(0) && Number.isInteger(+vals[1] / +vals[0]) && +vals[1] / +vals[0] > 1 && +vals[1] / +vals[0] <= 1000) {
      quantity = String(+vals[1] / +vals[0]); unit = vals[0]; total = vals[1];
    } else {
      total = vals[vals.length - 1];
      if (suffixQty && !qty) quantity = looseAmount(suffixQty[1], figures) ?? "1";
      if (qty) usedQtyPrefix = true;
    }
    if (D(total).lte(0) || D(quantity).lte(0)) continue;
    // "they charged me 166.98 this month for the server": the words before the amount are only filler, so use what comes after it.
    const before = trimDesc(label.replace(FILLER, ""));
    const lastAmount = nums[nums.length - 1];
    const after = trimDesc(trimDesc(desc.slice(lastAmount.index + lastAmount.text.length)).replace(AFTER_FILLER, ""));
    const description = (before.length >= 3 ? before : after.length >= 2 ? after : before || trimDesc(label)) || "Item";
    if (lines.length > MAX_LINES) break;
    // A dated line ("13/05/2026 Room charge") keeps its date, so two nights are not taken for one charge billed twice.
    const dated = new RegExp(`^\\s*(\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}|\\d{1,2} ${MONTH_RX}\\.? \\d{4})\\s`, "i").exec(raw)?.[1];
    lines.push({ description: dated ? `${description} (${dated})` : description, quantity, unitPrice: unit ?? unitOf(total, quantity), total, kind: FEE.test(description) ? "fee" : "item", ...(own ? { taxRate: own } : {}) });
  }

  // With two rates on one bill (21% room hire, 9% catering) no single rate applies to the whole of it.
  if (new Set([...taxByRate.keys(), ...lines.flatMap((l) => l.taxRate ?? [])].filter((k) => /^\d/.test(k)).map((k) => Number(k.replace(",", ".")))).size > 1) taxRate = undefined;

  // "BTW 21% 21,00 / BTW 9% 3,60 / Tax 24,60": a row with no rate that equals the rated rows together is their total, not a further tax.
  const rated = [...taxByRate].filter(([k]) => /^\d/.test(k)).reduce((a, [, v]) => a.plus(D(v)), D(0));
  const taxRows = [...taxByRate].filter(([k, v]) => /^\d/.test(k) || rated.isZero() || !D(v).eq(rated)).map(([, v]) => v);
  const taxAmount = taxTotalLine ?? (taxRows.length ? taxRows.reduce((a, v) => a.plus(D(v)), D(0)).toFixed(2) : undefined);

  let discounts = discountTotalLine ?? (discountLines.length ? discountLines.reduce((a, v) => a.plus(D(v)), D(0)).toFixed(2) : undefined);

  // The adjustments and payments are rows of their own here, so a summary of them must not be taken off a second time.
  if (signedAt.size) discounts = undefined;

  // ---- page subtotals ----
  // One subtotal per page or section, with no grand subtotal: the last one is not the bill's. Recognised only when together they are exactly the lines.
  if (subtotals.length > 1 && lines.length) {
    const sumOf = (vs: string[]) => vs.reduce((a, v) => a.plus(D(v)), D(0));
    const all = sumOf(lines.map((l) => l.total));
    if (!D(subtotals.at(-1)!).eq(all) && sumOf(subtotals).eq(all)) { subtotal = undefined; notes.push(`${subtotals.length} page or section subtotals add up to the lines, so none of them was taken as the bill's subtotal.`); }
  }

  // ---- earlier balance and money already paid ----
  let carriedDue: string | undefined;
  // They change what is due without being charges of this bill, so they never become lines, and never count as this period's spending.
  if (earlierRows.length || paidRows.length) {
    const sumOf = (rows: { value: string }[]) => rows.reduce((a, r) => a.plus(D(r.value)), D(0));
    const once = (rows: { text: string; value: string }[]) => [...new Map(rows.map((r) => [r.text, r])).values()];
    const stated = totals.length ? [...totals].sort((a, b) => a.prio - b.prio).at(-1)!.value : undefined;
    const adds = (total: string | undefined) => balances({ lines, discounts, taxAmount, total, totalOnly: false });
    const options = [{ earlier: sumOf(once(earlierRows)), paid: sumOf(once(paidRows)) }, { earlier: sumOf(earlierRows), paid: sumOf(paidRows) }];
    let outcome: string | undefined;
    if (stated && !adds(stated)) {
      for (const o of options) {
        const net = o.earlier.minus(o.paid);
        const own = D(stated).minus(net);
        if (net.isZero() || own.lte(0)) continue;
        // With no lines of its own, only a printed "current charges" figure can say what this bill charges.
        if (lines.length ? !adds(own.toFixed(2)) : !(currentCharges && D(currentCharges).eq(own))) continue;
        if (o.earlier.isZero()) {
          // A deposit or part payment against this bill itself: the charges stand, and what was paid comes off.
          discounts = D(discounts ?? 0).minus(net).toFixed(2);
          taxRate = undefined;
          outcome = `${net.negated().toFixed(2)} already paid was taken off the total. It is shown with the discounts, and the tax rate is not checked on this bill.`;
        } else {
          totals.push({ value: own.toFixed(2), prio: 3 });
          if (subtotal && lines.length && D(subtotal).minus(net).minus(lines.reduce((a, l) => a.plus(D(l.total)), D(0))).abs().lte("0.02")) subtotal = undefined;
          if (net.gt(0)) carriedDue = net.toFixed(2);
          outcome = net.gt(0)
            ? `The bill asks for ${D(stated).toFixed(2)}, which includes ${net.toFixed(2)} carried over from an earlier bill. This bill's own charges are ${own.toFixed(2)}. The ${net.toFixed(2)} is counted in the amount due but not as a new charge, and only once if the earlier bill is saved here too.`
            : `The bill asks for ${D(stated).toFixed(2)} after a credit of ${net.negated().toFixed(2)} on your account. This bill's own charges of ${own.toFixed(2)} are recorded; check the credit before you pay.`;
        }
        break;
      }
    }
    notes.push(outcome ?? "Earlier balances and payments on this bill were not counted as charges.");
  }
  if (currentCharges && !totals.length) totals.push({ value: currentCharges, prio: 0 });

  // ---- dates → invoice / due ----
  const invoiceDate = dates.find((d) => d.role === "invoice") ?? dates.find((d) => d.role === "none");
  // Only a date the bill calls the due date is one: an unlabelled date may be when the service was.
  const dueDate = dates.find((d) => d.role === "due");
  let acceptedDue = dueDate;
  let readMonthFirst = monthFirst; // the order the dates were finally read in, after any repair below
  ambiguousDate = Boolean((invoiceDate?.ambiguous) || (dueDate?.ambiguous));
  if (invoiceDate && dueDate && dueDate.iso < invoiceDate.iso) {
    // A due date before the invoice date is a misread. Try the month-first reading of ambiguous dates; otherwise do not accept the due date.
    const flip = (d: { iso: string; ambiguous: boolean }) => { const [y, a, b] = d.iso.split("-"); return d.ambiguous ? isoOf(+y, +b, +a) : null; };
    const inv2 = flip(invoiceDate) ?? invoiceDate.iso, due2 = flip(dueDate) ?? dueDate.iso;
    if ((flip(invoiceDate) || flip(dueDate)) && due2 >= inv2) {
      invoiceDate.iso = inv2; dueDate.iso = due2; readMonthFirst = !monthFirst;
      notes.push(`The dates only made sense ${monthFirst ? "day-first" : "month-first"} (due date after invoice date), so they were read that way: confirm them.`);
    } else {
      acceptedDue = undefined;
      notes.push(`The due date (${dueDate.iso}) is before the invoice date (${invoiceDate.iso}), so it was not accepted. Enter it by hand.`);
    }
  }

  // ---- vendor: first plain line that is not chatter, a heading or a figure ----
  if (!vendorName) {
    // The vendor comes from the original lines: joining a wrapped name with the figure below it would hide it behind that amount.
    const first = cleaned.slice(0, 6).find((l) => {
      const t = l.replace(/^[#*\-\s]+/, "");
      return /\p{L}{2}/u.test(t) && t.length <= MAX_VENDOR_CHARS && !CHATTER.test(t) && !money(scrub(t), figures).some((a) => a.hasDecimals || a.hasSymbol) && !NOISE.test(t)
        && !/^(?:invoice|receipt|bill|factuur|rechnung|statement|tax invoice|order|date|datum|due|facture|factura|fattura)\b/i.test(t) && !/[:=]/.test(t) && t.split(/\s+/).length <= 8;
    });
    if (first) { const raw = first.replace(/^[#*\-\s]+/, "").trim(); vendorName = titleCase(trimDesc(raw)) + (/\b[A-Za-z]\.[A-Za-z]\.$/.test(raw) ? "." : ""); }
  } else vendorName = titleCase(vendorName.slice(0, MAX_VENDOR_CHARS));

  const best = totals.sort((a, b) => a.prio - b.prio).at(-1)?.value;
  let totalOnly = false;
  if (!lines.length && best && bare.length && near(bare.reduce((a, l) => a.plus(D(l.total)), D(0)).toFixed(2), best)) lines.push(...bare);
  if (!lines.length && best) {
    lines.push({ description: "Invoice total (no line items found)", quantity: "1", unitPrice: best, total: best, kind: "item" });
    totalOnly = true;
    notes.push("No individual line items were found, so there is one line for the stated total. Most checks need real line items: add them if you can.");
  }
  if (lines.length && !totalOnly) notes.push(`Read ${lines.length} line${lines.length === 1 ? "" : "s"} from free text by matching amounts and keywords. Check each one against the bill.`);
  if (usedQtyPrefix) notes.push("Where a line starts with a quantity (for example “2x”), the amount was taken as the line total, not the price of one.");
  if (ambiguousDate) notes.push(`A date like 03/11/2026 could be day-first or month-first. It was read ${readMonthFirst ? "month-first" : "day-first"}${readMonthFirst === monthFirst && monthFirst ? ", because the bill is in dollars" : ""}: confirm it.`);
  // A "Currency: USD" header says it outright, so there is nothing to warn about.
  const stated = /^[ \t]*(?:currency|valuta)[ \t]*[:=][ \t]*[A-Z]{3}\b/im.test(text);
  if (preferred && currency && currency !== preferred && !stated) notes.push(`The text mentions ${currency}, not your usual ${preferred}.`);

  return {
    vendorName, number, date: invoiceDate?.iso, dueDate: acceptedDue?.iso, currency, taxRate,
    lines, subtotal, discounts, taxAmount, total: best, ambiguousDate, totalOnly, notes, ...(carriedDue ? { carriedDue } : {}), ...(signedAt.size ? { signedRows: true } : {}),
  };
}
