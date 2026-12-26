import { tableShape } from "../../security/budget";
import { clipLines } from "./limits";
import { D, isValidDecimal, round2, str2 } from "../audit/money";
import { signed, splitSign } from "../engine/signed";
import { normalizeInvoiceNumber, normalizeVendor, parseISO, COLUMN_LABEL, ORDINAL_NOUN, ROW_NUMBER } from "../audit/normalize";
import { isCurrency, SYMBOLS } from "../currencies";
import type { Currency } from "../types";
import { canonicalizeText, cleanText } from "./sanitize";
import { looseRead, markedRate, RATE_MARK } from "./loose";
import { findIbans, hasMixedScriptHomograph, isKnownIbanCountry, trimIban } from "../iban-guard";
import { splitLabelled } from "./split-labelled";
import { conflictNotes, conflictReport, readRows } from "./two-pass";
import { checkTaxBuckets, readTaxBuckets, unreadTaxTable } from "../engine/tax-buckets";
import { reconcile } from "./reconcile";
import { carriedFigures, isCarriedRow, isPageCarry } from "./carry-forward";
import { repairCandidates, repairNotes } from "./repairs";
import { billingPeriodNote } from "../audit/billing-period";
import { dayFirstToIso, detectLocale, detectNumberFormat, parseLocaleAmount, hasEuWords, type NumberLocale } from "./locale";
import { looksMedical } from "../medical";
import { MAX_DESC_CHARS, MAX_LINES, MAX_NUMBER_CHARS, MAX_VENDOR_CHARS, type ExtractedInvoice, type FieldKey } from "./types";

type Line = ExtractedInvoice["lines"][number];

const toCurrency = (raw: string | undefined): Currency | undefined => { const t = (raw ?? "").trim(); const up = t.toUpperCase(); return isCurrency(up) ? up : SYMBOLS[t]; };
/** Set for the duration of one `parseText` call (synchronous), so every amount and date in that bill is read with the same locale. */
let activeLocale: NumberLocale | undefined;
/** How this bill writes its figures, when the figures themselves say. */
let activeFigures: NumberLocale | undefined;
const num = (s: string | undefined, thousands = true): string | undefined => {
  if (!s) return undefined;
  let cleaned = s;
  for (const symbol of Object.keys(SYMBOLS)) cleaned = cleaned.replaceAll(symbol, "");
  const c0 = cleaned.trim().replace(/^[A-Za-z]{3}\s+|\s+[A-Za-z]{3}$/g, "");
  // Amounts are normalized to non-negative values; credit-note documents are normalized before parsing.
  // "1.250" with nothing after the group is European thousands, unless the bill itself writes its figures the US way. "0.250" never matches.
  if (thousands && activeFigures !== "us" && /^[1-9]\d{0,2}(\.\d{3})+$/.test(c0)) { const whole = c0.replace(/\./g, ""); return isValidDecimal(whole) ? whole : undefined; }
  const c = /^\d[\d\s\u00a0.,']*$/.test(c0) && /\d/.test(c0) ? parseLocaleAmount(c0, activeFigures, "decimal") : null;
  if (c !== null) return isValidDecimal(c) ? c : undefined;
  const plain = c0.replace(/\s/g, "");
  return isValidDecimal(plain) && !plain.startsWith("-") ? plain : undefined;
};
/** A line figure that may carry a sign ("-5.00", "−5.00", "(5.00)", "5.00-", "5.00 CR"). The digits are read exactly like any other amount; a zero never keeps a sign. */
const signedNum = (s: string | undefined, thousands = true): string | undefined => {
  if (!s) return undefined;
  const sp = splitSign(s);
  if (!sp) return undefined;
  const v = num(sp.core, thousands);
  return v === undefined ? undefined : signed(v, sp.negative);
};
const optionalNumber = (raw: string | undefined, field: string, thousands = true): string | undefined => {
  if (raw === undefined || !raw.trim()) return undefined;
  const value = num(raw, thousands);
  if (value === undefined) throw new Error(`${field} must be a non-negative number with up to 12 digits and 6 decimal places.`);
  return value;
};
/** A discount is taken off however it is signed: "12.50", "-12.50", "(12.50)" and "12.50 CR" are the same money off. */
const optionalDiscount = (raw: string | undefined): string | undefined => optionalNumber(raw === undefined ? undefined : splitSign(raw)?.core ?? raw, "Discounts");
const optionalRate = (raw: string | undefined, field: string): string | undefined => {
  if (raw === undefined || !raw.trim()) return undefined;
  const cleaned = raw.trim().endsWith("%") ? raw.trim().slice(0, -1).trim() : raw.trim();
  return optionalNumber(cleaned, field, false); // a rate such as 9.375 is never nine thousand
};
const iso = (s: string | undefined): string => {
  if (!s) return "";
  const t = s.trim();
  if (parseISO(t) !== null) return t;
  const ymd = /^(\d{4})[./](\d{1,2})[./](\d{1,2})$/.exec(t); // 2026/10/05 and 2026.10.05
  if (ymd) { const v = `${ymd[1]}-${ymd[2].padStart(2, "0")}-${ymd[3].padStart(2, "0")}`; if (parseISO(v) !== null) return v; }
  // Dutch/European bill (EUR, factuurdatum, BTW, KvK …): 04-05-2026 is 4 May.
  if (activeLocale === "eu") { const v = dayFirstToIso(t); if (v) return v; }
  const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(t);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    // Resolve only unambiguous slash dates. If both fields can be a month, ask the user instead of silently guessing.
    const [day, month] = a > 12 && b <= 12 ? [a, b] : b > 12 && a <= 12 ? [b, a] : [0, 0];
    if (day && month) {
      const v = `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      return parseISO(v) !== null ? v : t;
    }
  }
  return t; // leave as-is: the date rule will flag it
};

/**
 * Row numbers are dropped only when they read as a numbering: two or more, each higher than the one before. Gaps are allowed, because a
 * pasted part of a bill starts at 2 or skips a row. A trailing column heading ("— Qty") is dropped from every line.
 */
function tidyDescriptions(lines: Line[]): Line[] {
  const named = lines.map((l) => ({ ...l, description: l.description.replace(COLUMN_LABEL, "").replace(/\s*×\s*$/, "") || l.description }));
  const numbers = named.flatMap((l) => ROW_NUMBER.exec(l.description)?.[1] ?? []).map(Number);
  if (numbers.length < 2 || numbers.some((n, i) => i > 0 && n <= numbers[i - 1]) || named.some((l) => ORDINAL_NOUN.test(l.description))) return named;
  return named.map((l) => ({ ...l, description: l.description.replace(ROW_NUMBER, "") }));
}

/**
 * A line called a surcharge or fee may already be counted in the printed subtotal. Adding it again as a separate fee would report a subtotal
 * that is too high and a total that is too low, by the same amount. So: when the subtotal is the sum of every line, and the total does not
 * add the fees on top of it (that would be a real double charge, and must stay visible), the fee lines are ordinary lines of the subtotal.
 */
function feesInsideSubtotal(p: { subtotal?: string; discounts?: string; taxAmount?: string; total?: string }, lines: Line[]): Line[] {
  const fees = lines.filter((l) => l.kind === "fee").reduce((a, l) => a.plus(D(l.total)), D(0));
  if (p.subtotal === undefined || fees.isZero()) return lines;
  const all = lines.reduce((a, l) => a.plus(D(l.total)), D(0));
  const near = (a: ReturnType<typeof D>, b: ReturnType<typeof D>) => a.minus(b).abs().lte("0.02");
  if (!near(D(p.subtotal), all)) return lines;
  if (p.total !== undefined && near(D(p.total), D(p.subtotal).minus(D(p.discounts)).plus(D(p.taxAmount)).plus(fees))) return lines;
  return lines.map((l) => (l.kind === "fee" ? { ...l, kind: "item" as const } : l));
}

/**
 * Rows of a table that restate a balance, a payment or a page running total are not charges. A balance or payment that the stated total
 * (or subtotal) was worked out with is taken out of that figure too, so the bill still adds up on its own charges.
 */
function dropCarriedRows<T extends { lines: Line[]; subtotal?: string; discounts?: string; taxAmount?: string; total?: string }>(p: T): T & { carriedNote?: string; carriedDue?: string } {
  const carried = p.lines.filter((l) => isCarriedRow(l.description));
  const lines = p.lines.filter((l) => !isCarriedRow(l.description));
  if (!carried.length || !lines.length) return p;
  const add = (ls: Line[]) => ls.reduce((a, l) => a.plus(D(l.total)), D(0));
  const net = add(carried.filter((l) => !isPageCarry(l.description)));
  const near = (a: ReturnType<typeof D>, b: ReturnType<typeof D>) => a.minus(b).abs().lte("0.02");
  const own = add(lines);
  let { subtotal, total } = p;
  let carriedDue: string | undefined;
  if (!net.isZero()) {
    if (subtotal !== undefined && near(D(subtotal), own.plus(net))) subtotal = str2(D(subtotal).minus(net));
    if (total !== undefined) {
      const base = own.minus(D(p.discounts));
      if ([base, base.plus(D(p.taxAmount))].some((t) => near(D(total), t.plus(net)))) { total = str2(D(total).minus(net)); if (net.gt(0)) carriedDue = str2(net); }
    }
  }
  return { ...p, lines, subtotal, total, ...(carriedDue ? { carriedDue } : {}), carriedNote: `${carried.length} balance, payment or page-total row${carried.length === 1 ? " was" : "s were"} left out of the charges so nothing is counted twice.${carriedDue ? ` ${carriedDue} carried over from an earlier bill is counted in the amount due.` : ""}` };
}

/** Words that usually mean money back. They are only a hint: "Credit card surcharge" is a charge, so the figures have to agree too. */
const CREDIT_WORD = /\b(vermindering|teruggave|korting|creditering|tegoed|rebate|refund|credit(?!\s*card))\b/i;
type Stated = { subtotal?: string; discounts?: string; taxAmount?: string; taxRate?: string; total?: string; lines: Line[] };

/** Do the lines reach every figure the bill states? With neither a subtotal nor a total there is nothing to reach. */
function reaches(p: Stated, lines: Line[], discounts: ReturnType<typeof D>, slack = "0.02"): boolean {
  if (p.subtotal === undefined && p.total === undefined) return false;
  const add = (ls: Line[]) => ls.reduce((a, l) => a.plus(D(l.total)), D(0));
  const near = (a: ReturnType<typeof D>, b: ReturnType<typeof D>) => round2(a).minus(round2(b)).abs().lte(slack);
  const all = add(lines), fees = add(lines.filter((l) => l.kind === "fee"));
  if (p.subtotal !== undefined && !near(D(p.subtotal), all) && !near(D(p.subtotal), all.minus(fees))) return false;
  if (p.total === undefined) return true;
  const net = (p.subtotal === undefined ? all : D(p.subtotal)).minus(discounts);
  const onTop = p.subtotal !== undefined && !near(D(p.subtotal), all) ? fees : D(0);
  const totals = [net.plus(D(p.taxAmount)).plus(onTop), all.minus(discounts)]; // the second: prices that already include the tax
  if (p.taxAmount === undefined && p.taxRate !== undefined) totals.push(net.times(D(100).plus(D(p.taxRate))).div(100).plus(onTop));
  return totals.some((t) => near(D(p.total), t));
}

/**
 * A credit printed without a minus sign reads as a charge and leaves the bill not adding up. It is read as a credit only when the evidence
 * leaves one answer: a line with a credit word, and exactly one choice of such lines whose removal closes the bill to the cent. A choice is a
 * negative line if the subtotal is already net of it, otherwise a discount under the subtotal. With a near miss or two possible lines, nothing
 * is changed: the bill is held and the sign is only suggested. The person is told either way.
 */
function inferCredits(p: Stated): { lines: Line[]; discounts?: string; note?: string } {
  const asRead = { lines: p.lines, discounts: p.discounts };
  const found = p.lines.filter((l) => CREDIT_WORD.test(l.description) && D(l.total).gt(0));
  const discounts = D(p.discounts);
  if (!found.length || reaches(p, p.lines, discounts)) return asRead;
  const answers: ReturnType<typeof inferCredits>[] = [];
  for (const set of [...found.map((l) => [l]), ...(found.length > 1 ? [found] : [])]) {
    const names = set.map((l) => `"${l.description}"`).join(" and ");
    const negated = p.lines.map((l) => (set.includes(l) ? { ...l, kind: "item" as const, unitPrice: str2(D(l.unitPrice).abs().negated()), quantity: D(l.quantity).abs().toString(), total: str2(D(l.total).negated()) } : l));
    if (reaches(p, negated, discounts, "0")) { answers.push({ lines: negated, discounts: p.discounts, note: `${names} was read as a credit: the bill only adds up when it is taken off. Check it on the original.` }); continue; }
    const rest = p.lines.filter((l) => !set.includes(l));
    const more = discounts.plus(set.reduce((a, l) => a.plus(D(l.total)), D(0)));
    // The same credit may already be in the discount figure; then only the line has to go.
    const d = [more, discounts].find((x) => rest.length && reaches(p, rest, x, "0"));
    if (d) answers.push({ lines: rest, discounts: str2(d), note: `${names} was read as a discount, not a charge: the bill only adds up that way. Check it on the original.` });
  }
  return answers.length === 1 ? answers[0] : asRead;
}

function finalize(p: {
  vendorName?: string; number?: string; date?: string; dueDate?: string; currency?: string; taxRate?: string;
  lines: Line[]; subtotal?: string; discounts?: string; taxAmount?: string; total?: string; method: "csv" | "text" | "pdf" | "ocr"; defaultCurrency: Currency; isCredit?: boolean; signedRows?: boolean; carriedDue?: string;
}): ExtractedInvoice {
  // A numbered list states its own adjustments and payments as charges or credits, so none of its rows is set aside.
  const own: ReturnType<typeof dropCarriedRows<typeof p>> = p.signedRows ? p : dropCarriedRows(p);
  p = own;
  const credit = inferCredits({ ...p, lines: tidyDescriptions(p.lines) });
  p = { ...p, lines: credit.lines, discounts: credit.discounts };
  p = { ...p, lines: feesInsideSubtotal(p, p.lines) };
  const items = p.lines.filter((l) => l.kind === "item");
  const feeLines = p.lines.filter((l) => l.kind === "fee");
  const inferredEu = !p.currency?.trim() && /\b(?:b\.v\.|n\.v\.)(?!\w)|\b(btw|kvk|incassokosten|factuur|zakelijk|toestelverzekering|papieren|verlegd|nl\d{2}[a-z]{4})\b/i.test([p.vendorName ?? "", ...p.lines.map((l) => l.description)].join(" "));
  const currency = toCurrency(p.currency) ?? (inferredEu ? "EUR" : undefined);
  if (p.currency?.trim() && !currency) throw new Error(`Currency "${cleanText(p.currency, 16)}" isn't recognized. Enter a supported ISO code or symbol, such as EUR or €.`);
  const vendorName = p.vendorName ? cleanText(p.vendorName, MAX_VENDOR_CHARS) || undefined : undefined;
  const number = p.number ? cleanText(p.number, MAX_NUMBER_CHARS) || undefined : undefined;
  const sumItems = items.reduce((a, l) => a.plus(D(l.total)), D(0));
  const fees = feeLines.reduce((a, l) => a.plus(D(l.total)), D(0));
  const discounts = D(p.discounts);
  const gross = p.lines.reduce((a, l) => a.plus(D(l.total)), D(0));
  const taxableGroups = new Map<string, ReturnType<typeof D>>();
  for (const l of p.lines) {
    const rate = l.taxRate ?? p.taxRate;
    if (rate === undefined) continue;
    const normalized = D(rate).toString();
    taxableGroups.set(normalized, (taxableGroups.get(normalized) ?? D(0)).plus(D(l.total)));
  }
  const estimatedTax = [...taxableGroups].reduce((total, [rate, base]) => {
    const discountShare = gross.isZero() ? D(0) : discounts.times(base).div(gross);
    return total.plus(base.minus(discountShare).times(D(rate)).div(100));
  }, D(0));
  // Stated values are kept as-is. Only genuinely absent ones are derived, so a wrong stated total still gets audited.
  const subtotal = p.subtotal ?? str2(sumItems);
  // Prices that already include BTW/VAT: the lines add up to the stated total on their own, so the tax figure is a breakdown
  // inside them (rate / (100 + rate) of each group), not an extra charge on top.
  const taxInclusive = p.taxAmount === undefined && p.total !== undefined && taxableGroups.size > 0 && estimatedTax.gt(0)
    && gross.minus(discounts).minus(D(p.total)).abs().lte("0.02") && gross.minus(discounts).plus(estimatedTax).minus(D(p.total)).abs().gt("0.02");
  const embeddedTax = [...taxableGroups].reduce((t, [rate, base]) => {
    const discountShare = gross.isZero() ? D(0) : discounts.times(base).div(gross);
    return t.plus(base.minus(discountShare).times(D(rate)).div(D(100).plus(D(rate))));
  }, D(0));
  const taxAmount = p.taxAmount ?? (taxInclusive ? str2(embeddedTax) : taxableGroups.size ? str2(estimatedTax) : "0.00");
  const total = p.total ?? str2(D(subtotal).minus(discounts).plus(D(taxAmount)).plus(fees));
  // Credit lines may bring a bill down to nothing, but never below it: a bill that nets to less than zero is a credit memo and belongs in as one, with positive figures.
  if (!p.signedRows && (D(total).isNegative() || D(subtotal).isNegative() || D(fees).isNegative())) throw new Error("The credit lines are larger than the charges, so this bill adds up to less than zero. Upload it as a credit note instead.");
  const low: FieldKey[] = [];
  const homograph = vendorName !== undefined && hasMixedScriptHomograph(vendorName);
  if (!vendorName || homograph) low.push("vendorName");
  if (!number) low.push("number");
  if (!p.date || parseISO(p.date) === null) low.push("date");
  // A due date before the invoice date is a misread, not a fact: leave it out and ask.
  const dueBeforeInvoice = Boolean(p.date && p.dueDate && parseISO(p.date) !== null && parseISO(p.dueDate) !== null && p.dueDate < p.date);
  if (!p.dueDate || parseISO(p.dueDate) === null || dueBeforeInvoice) low.push("dueDate");
  if (!p.currency?.trim() || ["$", "¥"].includes(p.currency.trim())) low.push("currency");
  if (p.total === undefined) low.push("total");
  const finNotes = [
    ...(own.carriedNote ? [own.carriedNote] : []),
    ...(D(total).isNegative() ? [`This bill ends in a credit of ${str2(D(total).abs())}: there is nothing to pay, and the sender owes you that amount.`] : []),
    ...(credit.note ? [credit.note] : []),
    ...(homograph ? ["The vendor name mixes Latin letters with look-alike Cyrillic or Greek ones, a common trick to fake a payee. Check the name and the account number against a bill you trust."] : []),
    ...(dueBeforeInvoice ? [`The due date (${p.dueDate}) is before the invoice date (${p.date}), so it was not accepted. Enter it by hand.`] : []),
  ];
  return {
    vendorName: vendorName ?? "", number: number ?? "", date: p.date ?? "", dueDate: dueBeforeInvoice ? "" : p.dueDate ?? "",
    ...(finNotes.length ? { notes: finNotes } : {}),
    currency: currency ?? p.defaultCurrency, lines: p.lines,
    subtotal, discounts: str2(discounts), fees: str2(fees), taxAmount, taxRate: p.taxRate, total, ...(p.total === undefined ? { totalCalculated: true } : {}), lowConfidence: low, method: p.method,
    ...(looksMedical(vendorName ?? "", p.lines.map((l) => l.description)) ? { medical: true } : {}),
    ...(p.isCredit ? { isCredit: true } : {}),
    ...(own.carriedDue && !p.isCredit ? { carriedDue: own.carriedDue } : {}),
  };
}

const line = (description: string, quantity: string, unitPrice: string, total: string | undefined, kind: "item" | "fee", taxRate?: string): Line => ({
  description: cleanText(description, MAX_DESC_CHARS) || "Item", quantity, unitPrice, total: total ?? signed(str2(round2(D(quantity).abs().times(D(unitPrice).abs()))), D(quantity).isNegative() !== D(unitPrice).isNegative()), kind, taxRate,
});

/** Header-based CSV. Required: description, quantity, unit_price. Optional: line_total, kind, vendor, invoice_number, invoice_date, due_date, currency, tax_rate, discounts, tax, total, subtotal. */
export function parseCsv(text: string, defaultCurrency: Currency): ExtractedInvoice {
  const previous = activeFigures;
  try { return parseCsvCore(text, defaultCurrency); } finally { activeFigures = previous; }
}

function parseCsvCore(text: string, defaultCurrency: Currency): ExtractedInvoice {
  // A full-width comma inside a description must not turn into a column break.
  const content = canonicalizeText(text.replace(/(?<![0-9\uFF10-\uFF19])\uFF0C|\uFF0C(?![0-9\uFF10-\uFF19])/g, "\u3001"));
  // A CSV cell is one figure, so the file-wide separator is left alone: "1,5" in a quoted cell must not be re-read by its neighbours.
  activeFigures = undefined;
  const shape = tableShape(content);
  if (!shape.ok) throw new Error(shape.reason);
  const rows = splitCsv(content, detectDelimiter(content)).filter((r) => r.some((c) => c.trim() !== ""));
  if (rows.length < 2) throw new Error("The CSV needs a header row and at least one line item.");
  if (rows.length - 1 > MAX_LINES) throw new Error(`The CSV has more than ${MAX_LINES} line items. Split it into smaller invoices.`);
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const col = (r: string[], ...names: string[]) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0 && r[i]?.trim()) return r[i].trim(); } return undefined; };
  for (const need of ["description", "quantity", "unit_price"]) if (!head.includes(need)) throw new Error(`The CSV is missing a "${need}" column.`);
  const first = (...n: string[]) => { for (const r of rows.slice(1)) { const v = col(r, ...n); if (v) return v; } return undefined; };
  // One file is one bill. Rows that disagree would be added into one total, mixing currencies or two bills.
  const sameOnEveryRow = (label: string, read: (v: string) => string, ...names: string[]) => {
    const seen = new Set<string>();
    for (const r of rows.slice(1)) { const v = col(r, ...names); if (v) seen.add(read(v)); }
    if (seen.size > 1) throw new Error(`The CSV has more than one ${label} (${[...seen].slice(0, 3).map((v) => cleanText(v, 40)).join(", ")}). Upload one bill per file.`);
  };
  sameOnEveryRow("currency", (v) => toCurrency(v) ?? v.toUpperCase(), "currency");
  sameOnEveryRow("invoice number", normalizeInvoiceNumber, "invoice_number");
  sameOnEveryRow("vendor", normalizeVendor, "vendor");
  // The file's own amounts say which way it writes them, so "1.250" beside "2.000,50" is a thousand and more. Dates and names are not looked at.
  const amounts = ["unit_price", "line_total", "total_line", "subtotal", "discounts", "tax", "invoice_total", "total"].map((n) => head.indexOf(n)).filter((i) => i >= 0);
  activeFigures = detectNumberFormat(rows.slice(1).flatMap((r) => amounts.map((i) => r[i]?.trim() ?? "")).join("\n"));
  const taxRate = optionalRate(first("tax_rate"), "Tax rate");
  const problems: string[] = [];
  const lines: Line[] = [];
  rows.slice(1).forEach((r, i) => {
    const q = signedNum(col(r, "quantity"), false), p = signedNum(col(r, "unit_price"));
    if (!q || !p) { problems.push(`Row ${i + 2}: ${!q ? "quantity" : "unit price"} "${(col(r, !q ? "quantity" : "unit_price") ?? "").slice(0, 20)}" is not a number (up to 12 digits; a credit or adjustment line may be negative)`); return; }
    if (q.startsWith("-") && p.startsWith("-")) { problems.push(`Row ${i + 2}: quantity and unit price are both negative, which would turn a credit into a charge. Give the sign once.`); return; }
    const kind = col(r, "kind")?.toLowerCase() === "fee" ? "fee" : "item";
    const rawTotal = col(r, "line_total", "total_line");
    const lineTotal = rawTotal === undefined ? undefined : signedNum(rawTotal);
    if (rawTotal !== undefined && lineTotal === undefined) throw new Error(`Row ${i + 2} line total must be a number with up to 12 digits and 6 decimal places.`);
    const lineRate = optionalRate(col(r, "line_tax_rate"), `Row ${i + 2} tax rate`);
    lines.push(line(col(r, "description") ?? "Item", q, p, lineTotal, kind, lineRate ?? taxRate));
  });
  if (problems.length) throw new Error(`${problems.slice(0, 5).join("; ")}${problems.length > 5 ? `; and ${problems.length - 5} more rows` : ""}. Fix these in your file and upload it again.`);
  return finalize({
    vendorName: first("vendor"), number: first("invoice_number"), date: iso(first("invoice_date")), dueDate: iso(first("due_date")),
    currency: first("currency"), taxRate, lines, subtotal: optionalNumber(first("subtotal"), "Subtotal"), discounts: optionalDiscount(first("discounts")),
    taxAmount: optionalNumber(first("tax"), "Tax amount"), total: optionalNumber(first("invoice_total", "total"), "Invoice total"), method: "csv", defaultCurrency,
  });
}

export function detectDelimiter(text: string): string {
  const counts = new Map([[",", 0], [";", 0], ["\t", 0]]);
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && quoted && text[i + 1] === '"') { i++; continue; }
    if (c === '"') { quoted = !quoted; continue; }
    if (!quoted && (c === "\n" || c === "\r")) break;
    if (!quoted && counts.has(c)) counts.set(c, counts.get(c)! + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

export function splitCsv(text: string, delimiter: string): string[][] {
  const out: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === delimiter) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); out.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell); out.push(row);
  return out;
}

export const SAMPLE_TEXT = `Vendor: Brightline Telecom
Invoice #: BT-88105
Invoice date: 2026-11-25
Due date: 2026-12-09
Currency: EUR
Tax rate: 21%
Business fibre 500/500 | 1 | 49.00 | 49.00
Static IP address | 1 | 5.00 | 5.00 | fee
Subtotal: 49.00
Tax: 11.34
Total: 65.34`;

/** Key/value lines plus pipe-delimited items:  description | qty | unit price | total [| fee] */
export function parseText(rawText: string, defaultCurrency: Currency, method: "text" | "pdf" | "ocr" = "text"): ExtractedInvoice {
  // A table drawn with bars ("| Total 82,73 |") comes out of many PDFs and scans with the bars still on the line. They are the frame, not a column.
  // A framed table with column names ("| Description | Qty | Price | Amount |") is a printed table, not Overbill's own "a | b | c" format:
  // its cells become tabs, so the footer ("BTW 21%", "Totaal te betalen") is read the same way as under any other table.
  const framed = canonicalizeText(clipLines(rawText)).split("\n");
  const drawn = framed.some((r) => /^[ \t]*[|¦│]/.test(r) && r.split(/[|¦│]/).length >= 5 && /\p{L}/u.test(r) && !/\d/.test(r));
  const text = (drawn ? framed.map((r) => (/^[ \t]*[|¦│]/.test(r) ? r.replace(/^[ \t]*[|¦│]|[|¦│][ \t]*$/g, "").split(/[|¦│]/).map((c) => c.trim()).join("\t").replace(/^[-:=+ \t]+$/, "") : r)) : framed).map((r) => r.replace(/^[ \t]*[|¦│][ \t]?/, "").replace(/[ \t]?[|¦│][ \t]*$/, "")).join("\n"); // bounded input: no pattern below can be made to backtrack on a giant line
  const previous = activeLocale, previousFigures = activeFigures;
  activeLocale = detectLocale(text, /\b(EUR|USD|GBP)\b/.exec(text.toUpperCase())?.[1] ?? (/€/.test(text) ? "EUR" : undefined));
  activeFigures = detectNumberFormat(text) ?? activeLocale;
  try {
    const read = parseTextCore(text, defaultCurrency, method);
    // The reader lifts dates out of line descriptions, so the billing period is kept from the text itself.
    const period = billingPeriodNote(text);
    const kept = { ...read, ...carriedFigures(text, (raw) => parseLocaleAmount(raw, activeFigures, "decimal")) };
    return period ? { ...kept, notes: [...(kept.notes ?? []), period] } : kept;
  } finally { activeLocale = previous; activeFigures = previousFigures; }
}

function parseTextCore(text: string, defaultCurrency: Currency, method: "text" | "pdf" | "ocr"): ExtractedInvoice {
  const kv: Record<string, string> = {};
  const lines: Line[] = [];
  // Two labelled fields on one line ("Invoice date: 12/11/2026   Due date: 26/11/2026") are two fields, not one long date.
  const split = text.split(/\r?\n/).flatMap((r) => (r.includes("|") ? [r] : splitLabelled(r)));
  for (const raw of split) {
    const l = raw.trim();
    if (!l) continue;
    // A line that starts with "|" is a drawn table, not Overbill's own format: the loose reader handles it.
    // A two-cell row ("Small | 10.00") is a table too: own-format lines have at least three.
    if (!l.startsWith("|") && l.split("|").length >= 3) {
      if (!/\d/.test(l)) continue; // column names or a ruled line: no figure on it, so it is not a line of the bill
      const [d, q, p, t, k] = l.split("|").map((x) => x.trim());
      const qn = num(q, false), pn = signedNum(p); // a credit is written on the money; a negative quantity is still refused
      if (lines.length >= MAX_LINES) throw new Error(`More than ${MAX_LINES} line items. Split it into smaller invoices.`);
      if (!(d && qn && pn)) throw new Error(`Couldn't read the line "${l.slice(0, 60)}". Use: description | quantity | unit price | total`);
      const tn = t?.trim() ? signedNum(t) : undefined;
      if (t?.trim() && tn === undefined) throw new Error("Line total must be a number with up to 12 digits and 6 decimal places.");
      lines.push(line(d, qn, pn, tn, k?.toLowerCase() === "fee" ? "fee" : "item"));
      continue;
    }
    // Split on the first ":" or "=" instead of a lazy regex: that regex backtracked quadratically on long runs of spaces.
    const sep = l.search(/[:=]/);
    if (sep > 0 && sep <= 60) {
      const key = l.slice(0, sep).trim(), value = l.slice(sep + 1).trim();
      if (key && value && /^[A-Za-z #./]+$/.test(key)) kv[key.toLowerCase().replace(/[^a-z]/g, "")] = value;
    }
  }
  const vatIsRate = Boolean(kv["vat"]?.trim().endsWith("%"));
  // Two different rates in the header ("21% + 9%", or a VAT and a BTW row that disagree) mean no one rate covers the bill.
  const headerRates = new Set([kv["taxrate"], kv["vatrate"], kv["vat"], kv["btw"]].flatMap((v) => [...(v?.matchAll(/(\d{1,2}(?:[.,]\d+)?)\s?%/g) ?? [])].map((m) => Number(m[1].replace(",", ".")))));
  let mixed = headerRates.size > 1;
  const taxRate = mixed ? undefined : optionalRate(kv["taxrate"] ?? kv["vatrate"] ?? (vatIsRate ? kv["vat"] : undefined), "Tax rate");
  let loose: ReturnType<typeof looseRead> | undefined;
  if (lines.length === 0) {
    // Not in Overbill's own format (receipts, notes, other languages, tab-separated tables): read it loosely, and say what was assumed.
    loose = looseRead(text, defaultCurrency);
    if (!loose.lines.length) throw new Error("Couldn't find any line items or a total in that text. Paste the lines of the bill with their amounts, or use: description | quantity | unit price | total");
    if (loose.lines.length > MAX_LINES) throw new Error(`More than ${MAX_LINES} line items. Split it into smaller invoices.`);
    // Only a total was found, but the second pass sees priced rows: show those rows to be checked rather than one stand-in line.
    const seen = loose.totalOnly ? readRows(text, activeFigures).filter((r) => (r.role === "item" || r.role === "credit") && r.anchored !== undefined) : [];
    if (seen.length && seen.length <= MAX_LINES) {
      for (const r of seen) lines.push(line(r.text.replace(/\s*(?:[-−]?\s?(?:HK\$|[€$£¥])?\s?[-−]?\d[\d.,']*[.,]\d{2}\s?(?:CR|[€$£]|EUR|USD|GBP|HKD)?\s*)+[-)]?$/i, "") || r.text, "1", r.anchored!, r.anchored!, "item"));
      loose = { ...loose, totalOnly: false, notes: [...loose.notes.filter((n) => !n.startsWith("No individual line items")), `The rows could not be put together with certainty, so ${seen.length} priced row${seen.length === 1 ? " is" : "s are"} listed as they stand. Check each one.`] };
    } else for (const l of loose.lines) lines.push(line(l.description, l.quantity, l.unitPrice, l.total, l.kind, l.taxRate));
  }
  // A rate written on the line itself beats the one in the header: on a 21% bill the line marked "(9% BTW)" is still at 9%.
  for (const l of lines) {
    const own = markedRate(l.description);
    l.taxRate = own ?? l.taxRate ?? taxRate;
    if (own) l.description = l.description.replace(RATE_MARK, " ").replace(/\s{2,}/g, " ").replace(/\s*×\s*$/, "").trim() || l.description;
  }
  // A rate on only some lines would check the whole tax figure against part of the bill, so keep rates only when every line has one.
  if (lines.some((l) => !l.taxRate)) for (const l of lines) l.taxRate = undefined;
  if (new Set(lines.flatMap((l) => (l.taxRate ? [Number(l.taxRate.replace(",", "."))] : []))).size > 1) mixed = true;
  const L = loose; // values the person wrote as "Key: value" win; the loose read only fills gaps
  const ownVendor = kv["vendor"] ?? kv["from"] ?? kv["supplier"];
  const ownNumber = kv["invoice"] ?? kv["invoice#"] ?? kv["invoiceno"] ?? kv["invoicenumber"] ?? kv["no"];
  const ownDate = kv["invoicedate"] ?? kv["date"], ownDue = kv["duedate"] ?? kv["due"];
  // Own format but with header lines missing: read the text around the lines for them, and ask the person to confirm what was guessed.
  const H = !L && (!ownVendor || !ownNumber || !ownDate || !ownDue) ? looseRead(text, defaultCurrency) : undefined;
  const guessed: FieldKey[] = [];
  if (H) { if (!ownVendor && H.vendorName) guessed.push("vendorName"); if (!ownNumber && H.number) guessed.push("number"); if (!ownDate && H.date) guessed.push("date"); if (!ownDue && H.dueDate) guessed.push("dueDate"); }
  // "Date: 2 May 2026" is a labelled field the strict reader cannot turn into a date: use the loose reading of it.
  const pickDate = (own: string | undefined, read: string | undefined) => { const v = iso(own ?? read); return parseISO(v) !== null ? v : read ?? v; };
  const result = finalize({
    vendorName: ownVendor ?? L?.vendorName ?? H?.vendorName, number: ownNumber ?? L?.number ?? H?.number,
    date: pickDate(ownDate, L?.date ?? H?.date), dueDate: pickDate(ownDue, L?.dueDate ?? H?.dueDate), currency: kv["currency"] ?? L?.currency ?? H?.currency, taxRate: mixed ? undefined : taxRate ?? L?.taxRate, lines,
    subtotal: optionalNumber(kv["subtotal"] ?? L?.subtotal, "Subtotal"), discounts: optionalDiscount(kv["discount"] ?? kv["discounts"] ?? L?.discounts),
    taxAmount: optionalNumber(kv["tax"] ?? (vatIsRate ? undefined : kv["vat"]) ?? L?.taxAmount, "Tax amount"),
    total: L?.signedRows ? signedNum(kv["total"] ?? kv["amountdue"] ?? L.total) : optionalNumber(kv["total"] ?? kv["amountdue"] ?? L?.total, "Invoice total"), method, defaultCurrency, signedRows: L?.signedRows, carriedDue: L?.carriedDue,
  });
  // Two readings the figures alone cannot settle are asked about, never guessed silently.
  const doubts: string[] = [];
  const slashed = /^(\d{1,2})\/(\d{1,2})\/\d{4}$/;
  const slash = slashed.exec(ownDate?.trim() ?? "") ?? slashed.exec(ownDue?.trim() ?? "");
  if (activeLocale === "eu" && !hasEuWords(text) && slash && +slash[1] <= 12 && +slash[2] <= 12 && slash[1] !== slash[2]) { guessed.push("date"); doubts.push(`"${slash[0]}" was read day first. Check that it is not month first.`); }
  if (!activeLocale) {
    const amounts = [result.total, ...result.lines.map((l) => l.total)].map(Number);
    const odd = (text.match(/(?<![\d.,])[1-9]\d{0,2}[.,]\d{3}(?![\d.,])/g) ?? []).find((t) => amounts.some((a) => a === Number(t.replace(/[.,]/g, "")) || a === Number(t.replace(",", "."))));
    if (odd) { guessed.push("total"); doubts.push(`"${odd}" could be ${odd.replace(/[.,]/g, "")} or ${odd.replace(",", ".")}. Check the figure.`); }
  }
  // The cross-check: two passes over the rows, reported against what was assembled. It names rows; it never changes a figure.
  const sum = reconcile(result);
  const report = conflictReport(readRows(text, activeFigures), { lines: result.lines, discounts: result.discounts, currency: result.currency, residual: sum.status === "off" ? sum.difference : undefined });
  if (report) {
    result.conflicts = report;
    const said = conflictNotes(report, result.currency);
    if (said.length) result.notes = [...(result.notes ?? []), ...said];
  }
  if (sum.status === "off") {
    // Sign hints are already worded above, so only the other kinds are added to the notes.
    const fixes = repairCandidates(result);
    if (fixes.length) {
      result.conflicts = { ...(result.conflicts ?? { rows: [] }), repairs: fixes };
      const signSaid = report?.rows.some((r) => r.kind === "sign_hint");
      result.notes = [...(result.notes ?? []), ...repairNotes(signSaid ? fixes.filter((f) => f.kind !== "sign_flip") : fixes)];
    }
  }
  // The two passes giving different amounts for a row is a contradiction between reads: the person settles it.
  if (report?.rows.some((r) => r.kind === "passes_disagree")) guessed.push("total");
  // A printed table of several tax rates must agree with itself, the stated tax and the lines, to the minor unit.
  const taxTable = readTaxBuckets(text, result.currency, activeFigures), buckets = checkTaxBuckets(taxTable, result.lines, result);
  if (buckets.status === "unchecked" && unreadTaxTable(text, taxTable)) result.notes = [...(result.notes ?? []), "This bill shows more than one tax rate, but its tax table could not be read well enough to check it. Compare the tax rows yourself."];
  if (buckets.status === "mismatch") { guessed.push("total"); doubts.push(...buckets.problems); }
  const iban = findIbans(kv["iban"] ?? "").filter(isKnownIbanCountry)[0];
  if (iban) result.payDetails = { iban: trimIban(iban) };
  if (!L) return guessed.length ? { ...result, lowConfidence: [...new Set([...result.lowConfidence, ...guessed])], ...(doubts.length ? { notes: [...(result.notes ?? []), ...doubts] } : {}) } : result;
  // Everything the loose read guessed must be confirmed by the person before the audit runs.
  const low = new Set([...result.lowConfidence, ...guessed]);
  low.add("total");
  if (L.ambiguousDate) low.add("date");
  return { ...result, lowConfidence: [...low], notes: [...(result.notes ?? []), ...doubts, ...L.notes] };
}

/** Messy but realistic pastes, so people can see that "just paste whatever you have" works. */
export const MESSY_EXAMPLES: { label: string; hint: string; text: string }[] = [
  { label: "A café receipt", hint: "English receipt: check VAT and total", text: "Bean There Coffee Co\nReceipt #4471  12 Nov 2026\n2x Flat white  7.00\n1x Croissant 3.50\nSubtotal 10.50\nVAT 21% 2.20\nTotal due: €12.70" },
  { label: "A note to myself", hint: "Turn a casual message into line items", text: "hey here's the bill from northwind hosting\nthey charged me 166.98 this month for the server\nplus 9.99 backup addon\ntotal 176.97 thanks" },
  { label: "A Dutch utility bill", hint: "Dutch: VAT doesn’t match 21%", text: "ENERGIE NV\nFactuur nr: 2026-8812\nDatum 03-11-2026 Vervaldatum 17-11-2026\nStroom verbruik 312 kWh x 0,28 = 87,36\nVaste kosten 12,50\nBTW 21% 21,03\nTotaal te betalen 120,89 EUR" },
  { label: "An energy bill that doesn't add up", hint: "Dutch: total is €10 too high", text: "Noordkust Energie B.V.\nFactuur nr: 2026-114807\nDatum 21-11-2026 Vervaldatum 05-12-2026\nBTW-nr NL8123.45.678.B01\nStroom normaal 214 kWh x 0,2386 = 51,06\nStroom dal 98 kWh x 0,2217 = 21,73\nEnergiebelasting 312 kWh x 0,1088 = 33,95\nVaste leveringskosten 5,95\nNetbeheerkosten 24,47\nSubtotaal 137,16\nBTW 21% 28,80\nTotaal te betalen 175,96 EUR" },
  { label: "A dentist invoice with a repeat", hint: "Dutch: same treatment billed twice", text: "Tandartspraktijk De Linde\nDeclaratie nr: 2026-0417\nBehandeldatum 04-11-2026 Vervaldatum 18-11-2026\nPeriodiek mondonderzoek 1 x 26,64 = 26,64\nPeriodiek mondonderzoek 1 x 26,64 = 26,64\nRontgenfoto 1 x 18,37 = 18,37\nTotaal te betalen 71,65 EUR" },
  { label: "A phone plan with a new fee", hint: "Dutch: VAT charged above 21%", text: "Delta Mobiel\nFactuur nr: DM-2026-5530219\nDatum 14-11-2026 Vervaldatum 28-11-2026\nAbonnement Sim Only 12 GB 1 x 14,05 = 14,05\nServicekosten 1 x 2,07 = 2,07\nSubtotaal 16,12\nBTW 21% 4,39\nTotaal te betalen 20,51 EUR" },
];

/** True for one of the built-in made-up bills, unchanged. An edited one is the person's own text. */
export const isExampleText = (text: string) => [SAMPLE_TEXT, ...MESSY_EXAMPLES.map((x) => x.text)].some((t) => t.trim() === text.trim());

/** A ready-to-fill CSV in the format `parseCsv` reads. Header + one example row per kind. */
export const CSV_TEMPLATE = `description,quantity,unit_price,line_total,kind,vendor,invoice_number,invoice_date,due_date,currency,tax_rate,discounts,tax,invoice_total
Business fibre 500/500,1,49.00,49.00,item,Example Telecom,INV-1001,2026-11-01,2026-11-15,EUR,21,0,11.34,65.34
Static IP address,1,5.00,5.00,fee,,,,,,,,,
`;

/** A made-up bill with two planted problems, so the real CSV upload can be tried without a bill: 3 × 12.00 is printed as 48.00, and there is a paper statement fee. */
export const SAMPLE_OVERCHARGED_CSV = `description,quantity,unit_price,line_total,kind,vendor,invoice_number,invoice_date,due_date,currency,tax_rate,discounts,tax,invoice_total
Business fibre 500/500,1,49.00,49.00,item,Sample Telecom,SAMPLE-1001,2026-12-01,2026-12-15,EUR,21,0,21.41,123.36
Wi-Fi access points,3,12.00,48.00,item,,,,,,,,,
Paper statement fee,1,4.95,4.95,fee,,,,,,,,,
`;
/** True only for the untouched sample file (line endings aside). Once edited, it is treated as the person's own bill. */
export const isSampleCsv = (text: string) => text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim() === SAMPLE_OVERCHARGED_CSV.trim();
