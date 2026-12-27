/**
 * Turns the text lines of an invoice PDF into the "Key: value" + "description | qty | unit | total" form that
 * `parseText` already understands, so PDFs go through exactly the same validation as pasted text.
 * Pure and deterministic: no PDF library in here, which keeps it unit-testable.
 */

import { normalizeSignMarkers } from "../engine/signed";
import { RATE_MARK } from "./loose";
import { MAX_LINE_CHARS } from "./limits";
import { isCurrency } from "../currencies";
import { D, sum } from "../audit/money";
import { splitLabelled } from "./split-labelled";
import { ROLLUP_LABEL, solveLineSubsetSum } from "../audit/reconcile-math";
import { solveBudget } from "../audit/escalation";
import { findIbans, isKnownIbanCountry, trimIban } from "../iban-guard";

const MONEY =/^[-(]?[€$£¥]?\d[\d.,]*\)?$/;
const KEYWORD = /^(sub\s*-?\s*total|total(?:\s+due)?|amount\s+due|balance\s+due|grand\s+total|tax|vat|gst|discount|shipping|payment|invoice|date|due|currency|bill\s+to|ship\s+to|page|subtotaal|totaal|te\s+betalen|btw|korting|factuur\w*|vervaldatum|datum|zwischensumme|gesamt\w*|mwst|rechnung\w*|rabatt)\b/i;

/** Dutch and German bills write day-month-year: "03-11-2026" is 3 November. Only used where a Dutch/German label proves the convention. */
const dayFirst = (v: string) => { const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v.trim()); return m && +m[1] <= 31 && +m[2] <= 12 ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : v; };
const MONTHS: Record<string, number> = { jan: 1, januari: 1, january: 1, januar: 1, janvier: 1, feb: 2, februari: 2, february: 2, februar: 2, fevrier: 2, mar: 3, mrt: 3, maart: 3, march: 3, marz: 3, maerz: 3, mars: 3, apr: 4, april: 4, avril: 4, may: 5, mei: 5, mai: 5, jun: 6, juni: 6, june: 6, juin: 6, jul: 7, juli: 7, july: 7, juillet: 7, aug: 8, augustus: 8, august: 8, aout: 8, sep: 9, sept: 9, september: 9, septembre: 9, oct: 10, okt: 10, oktober: 10, october: 10, octobre: 10, nov: 11, november: 11, novembre: 11, dec: 12, dez: 12, december: 12, dezember: 12, decembre: 12 };
/** "12 Nov 2026", "12 november 2026", "Nov 12, 2026" as an ISO date; anything else is left exactly as written. */
export function textDate(v: string): string {
  const t = v.trim().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\./g, "");
  const m = /^(\d{1,2})(?:st|nd|rd|th|e)?\s+([a-z]{3,9})\s+(\d{4})$/.exec(t) ?? /^([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(t);
  if (!m) return v;
  const [day, mon, year] = /^\d/.test(m[1]) ? [m[1], m[2], m[3]] : [m[2], m[1], m[3]];
  const month = MONTHS[mon];
  return month && +day >= 1 && +day <= 31 ? `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}` : v;
}
/** Outer bars of a drawn table ("| Total 82,73 |") are the frame, not a column: left on, the row is read as Overbill's own format and lost. */
const clean = (s: string) => s.replace(/\s+/g, " ").trim().replace(/^[|¦│] ?/, "").replace(/ ?[|¦│]$/, "");
const stripMoney = (s: string) => s.replace(/\b[A-Z]{3}\b/g, "").replace(/[€$£¥]/g, "").replace(/\s+/g, "");
/** "9,00", "1.234,56" and "1,234.56" as numbers. Only used to add up several tax lines; single values pass through as written. */
function toDecimal(a: string) {
  const comma = a.lastIndexOf(","), dot = a.lastIndexOf(".");
  let n = a;
  if (comma >= 0 && dot >= 0) n = comma > dot ? a.replace(/\./g, "").replace(",", ".") : a.replace(/,/g, "");
  else if (comma >= 0) n = /^\d{1,3}(,\d{3})+$/.test(a) ? a.replace(/,/g, "") : a.replace(",", ".");
  return D(n.replace(/[()]/g, ""));
}
const isMoney = (t: string) => MONEY.test(t.replace(/^[A-Z]{3}$/, ""));

/** Splits trailing numeric tokens off a line: "Hosting 3 10.00 30.00" -> ["Hosting", ["3","10.00","30.00"]] */
function splitTrailingNumbers(line: string): [string, string[]] {
  const tokens = line.split(/\s+/);
  // A currency code after the amounts ("Hosting 1 10.00 10.00 EUR") is not another number.
  if (tokens.length > 2 && /^[A-Z]{3}$/.test(tokens[tokens.length - 1]) && isCurrency(tokens[tokens.length - 1]) && isMoney(tokens[tokens.length - 2])) tokens.pop();
  const nums: string[] = [];
  while (tokens.length > 1 && isMoney(tokens[tokens.length - 1])) nums.unshift(stripMoney(tokens.pop()!));
  return [tokens.join(" "), nums];
}

const LABELS: [RegExp, string][] = [
  // Dutch and German bills (Overbill is used in the Netherlands): the same fields under their own names.
  [/^(?:factuur|rechnungs?)\s*-?\s*(?:nummer|nr\.?|no\.?|#)\s*[:#]?\s*(.+)$/i, "Invoice #"],
  [/^(?:factuur|rechnungs)\s*datum\s*[:]?\s*(.+)$/i, "Invoice date NL"],
  [/^(?:vervaldatum|betaal\s*voor|uiterlijk|fällig(?:keit)?(?:sdatum)?|zahlbar\s+bis)\s*[:]?\s*(.+)$/i, "Due date NL"],
  [/^(?:datum)\s*[:]?\s*(.+)$/i, "Invoice date NL"],
  [/^(?:sub\s*totaal|subtotaal|zwischensumme)\s*[:]?\s*(.+)$/i, "Subtotal"],
  [/^(?:totaal\s+(?:excl\w*\.?|ex\.?)\s*(?:btw)?)\s*[:]?\s*(\d.*)$/i, "Subtotal"],
  [/^(?:korting|rabatt)\s*[:]?\s*-?\s*(.+)$/i, "Discount"],
  [/^(?:totaal\s+te\s+betalen|te\s+betalen|totaalbedrag|totaal\s+incl\w*(?:\s+btw)?|gesamt(?:betrag|summe)?|endbetrag|zu\s+zahlen|totaal(?!\s+(?!eur\b|usd\b|gbp\b)\p{L}{3,}))\s*[:]?\s*(.+)$/iu, "Total"],
  [/^invoice\s*(?:no\.?|number|num|#)\s*[:#]?\s*(.+)$/i, "Invoice #"],
  [/^invoice\s*date\s*[:]?\s*(.+)$/i, "Invoice date"],
  [/^(?:date\s*of\s*issue|issue\s*date|date)\s*[:]?\s*(.+)$/i, "Invoice date"],
  [/^(?:payment\s*)?due(?:\s*date)?\s*[:]?\s*(.+)$/i, "Due date"],
  [/^(?:vendor|supplier|from|seller)\s*[:]?\s*(.+)$/i, "Vendor"],
  [/^currency\s*[:]?\s*([A-Za-z]{3})\b/i, "Currency"],
  [/^sub\s*-?\s*total\s*[:]?\s*(.+)$/i, "Subtotal"],
  // "Total excl. VAT 120.20" is the subtotal and "Total VAT 25.24" is the tax: neither is the grand total.
  [/^total\s*(?:excl(?:uding)?\.?|ex\.?|net|before)\b[^\d]*?(\d.*)$/i, "Subtotal"],
  [/^total\s*(?:vat|tax|gst)\b[^\d]*?(\d.*)$/i, "Tax"],
  [/^(?:discounts?)\s*[:]?\s*-?\s*(.+)$/i, "Discount"],
  // Qualified intermediate totals ("Total before discount", "Total so far") are not the final amount.
  [/^(?:grand\s+total|total\s+due|amount\s+due|balance\s+due)\s*[:]?\s*(.+)$/i, "Total"],
  // The exclusion sits before the optional whitespace, so "Total so far 50.00" cannot slip past it by matching zero spaces.
  [/^total(?!\s*(?:before|so\s+far|excl|ex\.|net|vat|tax|gst|for\b))\s*[:]?\s*(.+)$/i, "Total"],
];

/** Lines that carry a number with decimals but are not charges: contact details, account numbers, dates, page counters. */
const NOT_A_CHARGE = /\b(iban|bic|swift|btw|vat\s*(no|nr|number)|kvk|tel|phone|fax|account|rekening|page|pagina|date|datum|due|vervaldatum|invoice|factuur|reference|kenmerk|customer|klant)\b/i;

const CUSTOMER_ACCOUNT = /incass|afschrijv|uw rekening|your account|lastschrift/i;
/** Drops the lines naming the customer's own account; a label on its own takes the number printed under it along. */
const withoutCustomerAccount = (lines: string[]) => lines.filter((l, i) => !CUSTOMER_ACCOUNT.test(l) && !(i > 0 && CUSTOMER_ACCOUNT.test(lines[i - 1]) && !findIbans(lines[i - 1]).some(isKnownIbanCountry)));

export function pdfLinesToText(inputLines: string[]): string {
  const rawLines = inputLines.slice(0, 5_000).map((l) => (l.length > MAX_LINE_CHARS ? l.slice(0, MAX_LINE_CHARS) : l));
  const lines = rawLines.flatMap((r) => splitLabelled(r)).map((l) => normalizeSignMarkers(clean(l))).filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>(), headers = new Set<string>(); // lines that were read as a header
  const taxRates: string[] = [], taxAmounts: string[] = [], ratedAmounts: string[] = [];
  const put = (k: string, v: string) => { if (!seen.has(k) && v) { seen.add(k); out.push(`${k}: ${v}`); } };

  for (const l of lines) {
    // Tax line first: "Tax (21%) 11.34" / "VAT 21% 11.34" / "VAT: 11.34"
    const tax = /^(?:tax|vat|gst|btw|mwst|ust)\b(?:\s+rate)?[^\dA-Za-z%-]*?(?:\(?(\d{1,2}(?:[.,]\d+)?)\s*%\)?)?(?:\s*(?:over|on|van)\s+(?:[€$£¥]|EUR)?\s*[\d.,]*\d)?[\s:]*([€$£¥]?\s*[\d.,]*\d)?\s*$/i.exec(l);
    if (tax && (tax[1] || tax[2])) {
      if (tax[1]) taxRates.push(tax[1].replace(",", "."));
      if (tax[2]) taxAmounts.push(stripMoney(tax[2]));
      if (tax[1] && tax[2]) ratedAmounts.push(stripMoney(tax[2]));
      continue;
    }
    const receipt = /^(?:bon|kassabon|receipt)\s*(?:no\.?|nr\.?|#)?\s*[:#]?\s*(\d[\w-]*)(?:\s+(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\.?,?\s+\d{4}))?\s*$/i.exec(l);
    if (receipt) { put("Invoice #", receipt[1]); if (receipt[2]) put("Invoice date", /[A-Za-z]/.test(receipt[2]) ? textDate(receipt[2].replace(",", "")) : /^receipt/i.test(l) ? receipt[2] : dayFirst(receipt[2])); continue; }
    let matched = false;
    for (const [re, key] of LABELS) {
      const m = re.exec(l);
      if (!m) continue;
      let v = m[1].trim();
      if (["Subtotal", "Discount", "Total", "Tax"].includes(key)) {
        // The last amount, including space-grouped digits ("1 234,56"), taken whole before grouping is removed.
        // A currency code after the amount ("Total 121.00 EUR") is not part of it.
        const trailing = /\s+([A-Za-z]{3})$/.exec(v);
        const body = trailing && isCurrency(trailing[1].toUpperCase()) ? v.slice(0, -trailing[0].length) : v;
        const amount = /((?:[-−(]\s*)?(?:[€$£¥]\s*)?\d{1,3}(?:[ \u00a0]\d{3})+(?:[.,]\d{1,2})?\)?|[-(]?[€$£¥]?\d[\d.,]*\)?)\s*$/.exec(body);
        if (!amount || !isMoney(amount[1].replace(/[ \u00a0]/g, ""))) continue;
        v = stripMoney(amount[1]);
        // "Total EUR 65.34": remember the currency if the document states it. Only real ISO codes count: "Total incl. VAT" must not become currency "VAT".
        const cur = (m[1].match(/\b[A-Z]{3}\b/g) ?? []).find(isCurrency) ?? (/€/.test(m[1]) ? "EUR" : /£/.test(m[1]) ? "GBP" : undefined);
        if (cur) put("Currency", cur);
      }
      if (key.endsWith(" NL")) put(key.slice(0, -3), textDate(dayFirst(v))); else put(key, /date$/i.test(key) ? textDate(v) : v);
      matched = true;
      headers.add(l);
      break;
    }
    if (matched) continue;
    const times = /^(.*?[A-Za-z].*?)\s+(\d+(?:[.,]\d+)?)\s*[x×]\s*([€$£]?\s?\d[\d.,]*)\s+(?:=\s*)?([€$£]?\s?\d[\d.,]*)$/i.exec(l);
    if (times) { out.push(`${times[1]} | ${times[2]} | ${stripMoney(times[3])} | ${stripMoney(times[4])}`); continue; }
    // Item row: description then 3 numbers (qty, unit, total), or 2 equal numbers (qty 1).
    const [desc, nums] = splitTrailingNumbers(l);
    // "Shipping 1 5.00 5.00" is a real charge, not a header; only skip keyword rows that are not shaped like items.
    const chargeRow = /^(shipping|payment)\b/i.test(l) && (nums.length >= 3 || (nums.length === 2 && nums[0] === nums[1]));
    if (KEYWORD.test(l) && !chargeRow) continue;
    if (desc && /[A-Za-z]/.test(desc)) {
      if (nums.length >= 3) { const [q, u, t] = nums.slice(-3); out.push(`${desc} | ${q} | ${u} | ${t}`); continue; }
      if (nums.length === 2 && nums[0] === nums[1]) { out.push(`${desc} | 1 | ${nums[0]} | ${nums[1]}`); continue; }
      // A description followed by one price ("Electricity usage 312 kWh  € 84,20"): utility bills, receipts and phone screenshots list
      // charges this way, with no quantity or unit price. The price must have two decimals, so dates, ids and page numbers are not taken for charges.
      const label = desc.replace(/\s*[€$£¥]\s*$/, "").trim();
      if (nums.length === 1 && /^(?:\d{1,3}(?:[.,]\d{3})+|\d{1,9})[.,]\d{2}$/.test(nums[0]) && label.replace(/[^A-Za-z]/g, "").length >= 3 && !NOT_A_CHARGE.test(label.replace(RATE_MARK, ""))) { out.push(`${label} | 1 | ${nums[0]} | ${nums[0]}`); continue; }
    }
  }
  dropRollupRows(out);
  // The account to pay is usually in the header or footer, which is not a charge row. A line about collecting from the customer names their own account.
  const iban = findIbans(withoutCustomerAccount(rawLines).join("\n")).find(isKnownIbanCountry);
  if (iban) put("IBAN", trimIban(iban));
  // Several tax lines (VAT 9% and VAT 21%): add the amounts and do not apply any single rate to every item.
  // A tax row with no rate that equals the rated rows together is their total, not a further tax.
  if (ratedAmounts.length && taxAmounts.length > ratedAmounts.length) {
    const rated = sum(ratedAmounts.map(toDecimal)), at = taxAmounts.findIndex((v) => !ratedAmounts.includes(v) && toDecimal(v).eq(rated));
    if (at >= 0) taxAmounts.splice(at, 1);
  }
  if (taxAmounts.length) put("Tax", taxAmounts.length > 1 ? sum(taxAmounts.map(toDecimal)).toFixed(2) : taxAmounts[0]);
  if (taxRates.length && new Set(taxRates).size === 1) put("Tax rate", taxRates[0]);
  if (lines.some((l) => /^(credit\s*(note|memo))\b/i.test(l) && !/\d/.test(l))) out.unshift("Type: credit note");
  // No labelled vendor: the first real line of an invoice is nearly always the issuing company.
  if (!seen.has("Vendor")) {
    const first = lines.find((l) => /[A-Za-z]{3}/.test(l) && !/^(invoice|tax invoice|receipt|bill|page)\b/i.test(l) && !headers.has(l) && !isMoney(l.split(" ")[0]));
    if (first) out.unshift(`Vendor: ${first.slice(0, 100)}`);
  }
  return out.join("\n");
}

/** Rebuilds visual lines from positioned text items (pdf.js gives x/y per fragment, not lines). */
export function groupIntoLines(items: { str: string; x: number; y: number; w: number }[]): string[] {
  const rows: { y: number; parts: { x: number; w: number; str: string }[] }[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    // The nearest baseline, not the first one within reach: with tight rows the first match can pull a price onto the row above.
    let row: (typeof rows)[number] | undefined;
    for (const r of rows) {
      const dy = Math.abs(r.y - it.y);
      // Two pieces printed over the same stretch of the page on different baselines are two rows, however close.
      if (dy >= 4 || (dy > 0.5 && r.parts.some((p) => it.x < p.x + p.w - 1 && p.x < it.x + it.w - 1))) continue;
      if (!row || dy < Math.abs(row.y - it.y)) row = r;
    }
    if (row) row.parts.push({ x: it.x, w: it.w, str: it.str });
    else rows.push({ y: it.y, parts: [{ x: it.x, w: it.w, str: it.str }] });
  }
  return rows.sort((a, b) => b.y - a.y).map((r) => {
    const parts = r.parts.sort((a, b) => a.x - b.x);
    let line = "";
    let end = -Infinity;
    for (const p of parts) { line += (line && p.x - end > 1 ? " " : "") + p.str; end = p.x + p.w; }
    return line;
  });
}

const ROW = /^(.*?) \| ([^|]+) \| ([^|]+) \| ([^|]+)$/;

/**
 * Multi-page bills: page 1 restates each category ("Totaal stroom 1 84,20 84,20") and pages 2-3 list the sub-lines that add up to it.
 * A row with a summary label whose amount is exactly the sum of two or more other rows is a rollup of them: keep the leaf rows only.
 */
function dropRollupRows(out: string[]) {
  const rows = out.map((l, i) => { const m = ROW.exec(l); return m ? { i, desc: m[1], total: toDecimal(m[4]).toFixed(2) } : null; }).filter((r): r is { i: number; desc: string; total: string } => r !== null);
  const drop = new Set<number>(), spend = solveBudget();
  for (const r of rows) {
    // Past the budget a rollup row stays in, the total then does not add up, and the bill is held for the person.
    if (!ROLLUP_LABEL.test(r.desc) || !spend()) continue;
    const others = rows.filter((o) => o.i !== r.i && !drop.has(o.i) && !ROLLUP_LABEL.test(o.desc));
    const target = Math.round(Number(r.total) * 100);
    const match = solveLineSubsetSum(others.map((o) => ({ id: String(o.i), description: o.desc, quantity: "1", unitPrice: o.total, total: o.total, kind: "item" as const })), target, 0);
    if (match && match.items.length >= 2 && match.residualCents === 0) drop.add(r.i);
  }
  for (const i of [...drop].sort((a, b) => b - a)) out.splice(i, 1);
}
