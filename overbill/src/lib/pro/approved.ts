/**
 * Three-way match against what was approved: a quote, purchase order, timesheet or rate card attached to a bill. The bill's billed
 * quantities and hours are checked against the approved units, and unit prices against the approved rate. Quantities are exact decimals;
 * every money figure that comes out is rounded once to the currency's minor unit.
 */
import { D, Decimal, formatMoney, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { makeFinding, lineTaxFactor, withTax } from "../audit/rules/util";
import type { Rule } from "../audit/types";
import { fromMinor, toMinor } from "../engine/minor";
import { splitCsv } from "../extraction/parsers";
import type { ApprovedKind, ApprovedLine, Invoice, InvoiceLineItem } from "../types";

export const MAX_APPROVED_DOCS = 6;
export const MAX_APPROVED_LINES = 300;
const NUM = /^\d{1,9}(\.\d{1,6})?$/;
const num = (s: string | undefined): string | undefined => { const t = s?.trim().replace(/^[^\d.,-]+/, "").replace(/\s+/g, ""); if (!t) return undefined; const n = t.includes(",") && !t.includes(".") ? t.replace(",", ".") : t.replace(/,/g, ""); const k = /^[.]\d/.test(n) ? `0${n}` : n; return NUM.test(k) ? k : undefined; };

const H = {
  item: /^(item|description|task|service|activity|role|person|name|employee|consultant|resource|product|omschrijving|taak)$/,
  qty: /^(qty|quantity|units|hours|hrs|hour|uren|aantal|days|(approved|received|delivered)_?(qty|quantity|hours|units)|received|delivered)$/,
  price: /^(rate|price|unit_?price|hourly_?rate|unit_?cost|tarief|prijs|approved_?(rate|price))$/,
  date: /^(date|day|datum|month|period|maand)$/,
};
const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

export interface ApprovedParse { lines: ApprovedLine[]; error?: string; /** Rows left out (blank, or outside the month asked for). */ skipped: number }
/**
 * Reads a quote, PO, rate card or timesheet pasted or dropped as CSV. A header row is used when there is one (item / quantity / rate columns,
 * and for a timesheet a date and hours); otherwise the columns are item, quantity, unit price. Timesheet rows for the same item are added up.
 */
export function parseApprovedCsv(text: string, kind: ApprovedKind, opts: { month?: string } = {}): ApprovedParse {
  const body = text.replace(/^﻿/, "").trim();
  if (!body) return { lines: [], error: "Paste or drop the file's rows first.", skipped: 0 };
  const first = body.split(/\r?\n/, 1)[0];
  const count = (c: string) => first.split(c).length - 1;
  const delim = count("\t") > 0 && count("\t") >= count(",") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows = splitCsv(body, delim).filter((r) => r.some((c) => c.trim()));
  if (rows.length > 20_000) return { lines: [], error: "That file has too many rows (the limit is 20,000).", skipped: 0 };
  const heads = rows[0].map(norm);
  const has = (re: RegExp) => heads.findIndex((h) => re.test(h));
  const header = has(H.item) >= 0 || has(H.qty) >= 0 || has(H.price) >= 0;
  const col = header ? { item: has(H.item), qty: has(H.qty), price: has(H.price), date: has(H.date) } : { item: 0, qty: 1, price: 2, date: -1 };
  if (header && col.item < 0 && !(kind === "timesheet" && col.qty >= 0)) return { lines: [], error: "There is no item, task or description column.", skipped: 0 };
  const data = header ? rows.slice(1) : rows;
  const sums = new Map<string, { match: string; qty?: Decimal; price?: string }>();
  let skipped = 0;
  for (const r of data) {
    const match = (col.item >= 0 ? r[col.item] : "hours")?.trim().replace(/\s+/g, " ").slice(0, 120);
    const qty = col.qty >= 0 ? num(r[col.qty]) : undefined, price = col.price >= 0 ? num(r[col.price]) : undefined;
    if (!match || (qty === undefined && price === undefined)) { skipped++; continue; }
    if (opts.month && col.date >= 0) { const d = (r[col.date] ?? "").trim(); const m = /^(\d{4})-(\d{2})/.exec(d); if (m && `${m[1]}-${m[2]}` !== opts.month) { skipped++; continue; } }
    if (kind === "timesheet" && qty === undefined) { skipped++; continue; }
    const k = normalizeDescription(match), cur = sums.get(k);
    if (cur) { if (qty !== undefined) cur.qty = (cur.qty ?? D(0)).plus(qty); if (price !== undefined && cur.price === undefined) cur.price = price; } else sums.set(k, { match, ...(qty !== undefined ? { qty: D(qty) } : {}), ...(price !== undefined ? { price } : {}) });
  }
  const lines = [...sums.values()].map<ApprovedLine>((s) => ({ match: s.match, ...(kind !== "rate_card" && s.qty ? { quantity: s.qty.toString() } : {}), ...(s.price !== undefined && kind !== "receipt" ? { unitPrice: s.price } : {}) }));
  if (!lines.length) return { lines: [], error: "No usable rows. Each row needs an item and a quantity (or a rate).", skipped };
  if (lines.length > MAX_APPROVED_LINES) return { lines: [], error: `Keep it under ${MAX_APPROVED_LINES} items.`, skipped };
  if (kind !== "rate_card" && lines.every((l) => l.quantity === undefined)) return { lines: [], error: "That file has no quantities or hours.", skipped };
  return { lines, skipped };
}

export type ApprovedStatus = "ok" | "over_quantity" | "over_price" | "both" | "under";
export interface ApprovedRow {
  docId: string; kind: ApprovedKind; docName: string; match: string; lineId: string; lineIds: string[];
  billedQty: string; approvedQty: string | null;
  billedUnit: string; approvedUnit: string | null;
  /** Billed units beyond the approved ones (0 when within), priced at the billed unit price, in minor units of the bill's currency. */
  overQty: string; overQtyMinor: string;
  /** Price above the approved rate on the billed quantity, in minor units. */
  overPriceMinor: string;
  status: ApprovedStatus;
}
export interface ApprovedCheck { rows: ApprovedRow[]; /** Item lines no approved line covers (quotes and POs only). */ outOfScope: InvoiceLineItem[] }

/** Compares a bill with everything attached to it. Matching is by the words of the approved item inside the bill line, longest first. */
export function matchApproved(inv: Invoice): ApprovedCheck {
  const rows: ApprovedRow[] = [], cur = inv.currency;
  const items = inv.lineItems.filter((l) => l.kind === "item");
  const uncovered = new Set<string>(items.map((l) => l.id));
  for (const doc of inv.approved ?? []) {
    const claimed = new Set<string>(), covered = new Set<string>();
    for (const a of [...doc.lines].sort((x, y) => y.match.length - x.match.length)) {
      const key = normalizeDescription(a.match);
      if (!key) continue;
      const lines = items.filter((l) => !claimed.has(l.id) && normalizeDescription(l.description).includes(key));
      if (!lines.length) continue;
      lines.forEach((l) => { claimed.add(l.id); covered.add(l.id); });
      const qty = lines.reduce((s, l) => s.plus(D(l.quantity)), D(0)), total = lines.reduce((s, l) => s.plus(D(l.total)), D(0));
      const unit = qty.gt(0) ? total.div(qty) : D(0);
      const approvedQty = a.quantity !== undefined ? D(a.quantity) : null;
      const over = approvedQty !== null && qty.gt(approvedQty) ? qty.minus(approvedQty) : D(0);
      // Money at the billed unit price, rounded once.
      const overQtyMinor = toMinor(over.times(unit).toFixed(8), cur);
      let priceExcess = D(0);
      if (a.unitPrice !== undefined && doc.kind !== "receipt") for (const l of lines) { const lu = D(l.unitPrice); if (lu.gt(D(a.unitPrice))) priceExcess = priceExcess.plus(lu.minus(D(a.unitPrice)).times(D(l.quantity))); }
      const overPriceMinor = toMinor(priceExcess.toFixed(8), cur);
      const status: ApprovedStatus = over.gt(0) && overPriceMinor > BigInt(0) ? "both" : over.gt(0) ? "over_quantity" : overPriceMinor > BigInt(0) ? "over_price" : approvedQty !== null && qty.lt(approvedQty) ? "under" : "ok";
      rows.push({ docId: doc.id, kind: doc.kind, docName: doc.name, match: a.match, lineId: lines[0].id, lineIds: lines.map((l) => l.id), billedQty: qty.toString(), approvedQty: approvedQty?.toString() ?? null, billedUnit: unit.toDecimalPlaces(4).toString(), approvedUnit: a.unitPrice ?? null, overQty: over.toString(), overQtyMinor: overQtyMinor.toString(), overPriceMinor: overPriceMinor.toString(), status });
    }
    if (doc.kind === "quote" || doc.kind === "po") for (const id of covered) uncovered.delete(id);
  }
  const scoped = (inv.approved ?? []).some((d) => d.kind === "quote" || d.kind === "po");
  const outOfScope = scoped ? items.filter((l) => uncovered.has(l.id) && D(l.total).gt(0)) : [];
  return { rows, outOfScope };
}

const KIND_LABEL: Record<ApprovedKind, string> = { quote: "quote", po: "purchase order", timesheet: "timesheet", rate_card: "rate card", receipt: "delivery receipt" };
export const approvedKindLabel = (k: ApprovedKind) => KIND_LABEL[k];

/** Findings from the attached documents: billed beyond approved units or hours, priced above the approved rate, or not in the approved scope at all. */
export const approvedRules: Rule = (inv) => {
  if (!inv.approved?.length || inv.isCredit) return [];
  const { rows, outOfScope } = matchApproved(inv);
  const m = (minor: string) => formatMoney(fromMinor(BigInt(minor), inv.currency), inv.currency);
  const out = rows.flatMap((r) => {
    const line = inv.lineItems.find((l) => l.id === r.lineId)!, kind = KIND_LABEL[r.kind], findings = [];
    if (r.overQty !== "0") {
      const risk = withTax(D(fromMinor(BigInt(r.overQtyMinor), inv.currency)), lineTaxFactor(inv, line.taxRate));
      findings.push(makeFinding(inv, {
        ruleId: "contract_rate", key: `pro-units-${r.docId}-${line.id}`, classification: "REVIEW_NEEDED", severity: "high",
        title: r.kind === "receipt" ? `Billed ${r.billedQty}, only ${r.approvedQty} received: "${r.match}"` : `Billed ${r.billedQty}, ${kind} allows ${r.approvedQty}: "${r.match}"`,
        explanation: r.kind === "receipt" ? `The ${kind} "${r.docName}" shows ${r.approvedQty} received for this item. The bill charges ${r.billedQty}, which is ${r.overQty} more than arrived.` : `The ${kind} "${r.docName}" ${r.kind === "timesheet" ? "records" : "approves"} ${r.approvedQty} for this item. The bill charges ${r.billedQty}, which is ${r.overQty} more.`,
        expected: `${r.approvedQty} units`, actual: `${r.billedQty} units`, difference: formatMoney(risk, inv.currency),
        evidence: [`Bill line "${line.description}": ${r.billedQty} at ${r.billedUnit}`, `${kind[0].toUpperCase()}${kind.slice(1)} "${r.docName}": ${r.approvedQty}`, `Extra units at the billed price: ${m(r.overQtyMinor)}`],
        confidence: "high", confidenceReason: `Compares the bill with the ${kind} you attached.`,
        uncertainty: r.kind === "receipt" ? "A part delivery still on its way, or a receipt that was not updated, can explain the gap." : r.kind === "timesheet" ? "Time logged somewhere else, or an approved change order, can explain extra hours." : "A change order or a later approval can explain extra units.",
        recommendedAction: r.kind === "receipt" ? `Ask the vendor to credit the ${r.overQty} not received, or to prove it was delivered.` : `Send the ${kind} and ask for the extra ${r.overQty} to be credited or approved in writing.`, amountAtRisk: risk,
      }));
    }
    if (r.overPriceMinor !== "0" && r.approvedUnit !== null) {
      const risk = withTax(D(fromMinor(BigInt(r.overPriceMinor), inv.currency)), lineTaxFactor(inv, line.taxRate));
      findings.push(makeFinding(inv, {
        ruleId: "contract_rate", key: `pro-rate-${r.docId}-${line.id}`, classification: "REVIEW_NEEDED", severity: "medium",
        title: `Priced above the ${kind}: "${r.match}"`,
        explanation: `The ${kind} "${r.docName}" gives ${r.approvedUnit} per unit. The bill charges ${r.billedUnit}.`,
        expected: `${r.approvedUnit} per unit`, actual: `${r.billedUnit} per unit`, difference: formatMoney(risk, inv.currency),
        evidence: [`Bill line "${line.description}": ${r.billedQty} at ${r.billedUnit}`, `${kind[0].toUpperCase()}${kind.slice(1)} "${r.docName}": ${r.approvedUnit} per unit`, `Above the approved rate, on the billed quantity: ${m(r.overPriceMinor)}`],
        confidence: "high", confidenceReason: `Compares the bill with the ${kind} you attached.`,
        uncertainty: "A newer rate agreed after this document would explain it.",
        recommendedAction: "Ask for a corrected bill at the approved rate, or for the newer agreement in writing.", amountAtRisk: risk,
      }));
    }
    return findings;
  });
  for (const l of outOfScope) out.push(makeFinding(inv, {
    ruleId: "contract_rate", key: `pro-scope-${l.id}`, classification: "REVIEW_NEEDED", severity: "medium",
    title: `Not in the approved scope: "${l.description}"`,
    explanation: `This line is not covered by any item on the quote or purchase order attached to this bill.`,
    expected: "An approved item", actual: l.description, difference: formatMoney(str2(D(l.total)), inv.currency),
    evidence: [`Line "${l.description}": ${l.total}`, `Approved items: ${(inv.approved ?? []).filter((d) => d.kind === "quote" || d.kind === "po").flatMap((d) => d.lines.map((x) => x.match)).slice(0, 8).join(", ") || "none"}`],
    confidence: "medium", confidenceReason: "The match is by the words in the description.", uncertainty: "The approved item may be worded differently from the bill.",
    recommendedAction: "Ask what this charge is for and where it was approved.", amountAtRisk: str2(D(l.total)),
  }));
  return out;
};
