/**
 * Numeric guardrails for OCR'd or PDF-read invoices. Flags only: nothing here changes a figure, and a disagreement is never settled by picking a side.
 *   decimalShiftFlags  a line whose figures would balance if one column's decimal point moved, or whose total belongs to the row beside it
 *   carryoverCheck     brought-forward / carried-forward figures across pages, and the sum of all pages against the stated subtotal
 *   dualPassAgreement  two independent reads of the same document must agree on every number; any difference is `needs_review`
 * Exact integer arithmetic throughout (ScaledSum), so a cent is never lost to a float.
 */
import { ScaledSum, parseExact } from "../engine/alloc";
import { fromMinor, toMinor } from "../engine/minor";
import { parseLocaleAmount, type NumberLocale } from "./locale";
import type { ExtractedInvoice, FieldKey } from "./types";

const ZERO = BigInt(0), ONE = BigInt(1);
const abs = (n: bigint) => (n < ZERO ? -n : n);

export interface GuardLine { quantity: string; unitPrice: string; total: string }
export type GuardKind = "decimal_shift" | "column_misalignment";
export interface GuardFlag {
  kind: GuardKind;
  /** Zero-based line, or null for the document total. */
  line: number | null;
  field: "quantity" | "unitPrice" | "total";
  from: string;
  /** The value that would balance the line. A hint for the person: never applied here. */
  suggested?: string;
  detail: string;
}

const product = (q: string, u: string, cur: string): bigint | null => { const s = new ScaledSum(); return s.addProduct(q, u) ? s.toMinor(cur) : null; };
/** Moves the decimal point of an exact amount by k places without rounding. */
function shift(v: string, k: number): string | null {
  const p = parseExact(v);
  if (!p || p.n <= ZERO) return null;
  const digits = p.n.toString().padStart(p.scale + 1, "0");
  const point = digits.length - p.scale + k;
  const whole = point <= 0 ? "0" : point >= digits.length ? digits + "0".repeat(point - digits.length) : digits.slice(0, point);
  const frac = point <= 0 ? "0".repeat(-point) + digits : point >= digits.length ? "" : digits.slice(point);
  const out = `${whole.replace(/^0+(?=\d)/, "")}${frac.replace(/0+$/, "") ? "." + frac.replace(/0+$/, "") : ""}`;
  return out;
}
const SHIFTS = [-3, -2, -1, 1, 2, 3];
const minor = (v: string, cur: string) => (parseExact(v) ? toMinor(v, cur) : null);

export function decimalShiftFlags(lines: readonly GuardLine[], currency: string, doc?: { /** What the line totals should add up to (the stated subtotal). Settles which column of a mismatched line is wrong. */ subtotal?: string; /** The printed total and what the parts say it should be. */ total?: string; expectedTotal?: string }): GuardFlag[] {
  const flags: GuardFlag[] = [];
  const exp = lines.map((l) => product(l.quantity, l.unitPrice, currency)), got = lines.map((l) => minor(l.total, currency));
  const bad = lines.map((_, i) => exp[i] !== null && got[i] !== null && abs(got[i]! - exp[i]!) > ONE);
  lines.forEach((l, i) => {
    if (!bad[i]) return;
    const e = exp[i]!, t = got[i]!;
    // 1. A single column one to three places off. Every fix that balances the line is collected: a suggestion is made only when exactly one does.
    const fits: { field: GuardFlag["field"]; alt: string; k: number }[] = [];
    for (const field of ["unitPrice", "quantity", "total"] as const) {
      for (const k of SHIFTS) {
        const alt = shift(l[field], k);
        if (alt === null) continue;
        const ok = field === "total" ? abs(minor(alt, currency)! - e) <= ONE : (() => { const p = field === "unitPrice" ? product(l.quantity, alt, currency) : product(alt, l.unitPrice, currency); return p !== null && abs(p - t) <= ONE; })();
        if (ok) fits.push({ field, alt, k });
      }
    }
    // The stated sum of the lines settles which column is wrong when it is known: a total fix must make the lines add up, a qty/price fix needs the stated totals to add up.
    const net = doc?.subtotal === undefined ? null : minor(doc.subtotal, currency);
    if (net !== null && fits.length > 1) {
      const stated = got.reduce<bigint>((a, g) => a + (g ?? ZERO), ZERO);
      const kept = fits.filter((x) => (x.field === "total" ? abs(stated - t + minor(x.alt, currency)! - net) : abs(stated - net)) <= ONE);
      if (kept.length) fits.splice(0, fits.length, ...kept);
    }
    if (fits.length === 1) { const { field, alt, k } = fits[0]; flags.push({ kind: "decimal_shift", line: i, field, from: l[field], suggested: alt, detail: `Line ${i + 1}: the figures balance if ${field} ${l[field]} is ${alt} (decimal point ${k > 0 ? "right" : "left"} by ${Math.abs(k)}).` }); return; }
    if (fits.length > 1) { flags.push({ kind: "decimal_shift", line: i, field: fits[0].field, from: l[fits[0].field], detail: `Line ${i + 1}: more than one column could be a decimal slip (${[...new Set(fits.map((x) => x.field))].join(", ")}). Check it against the original.` }); return; }
    // 2. The total belongs to a neighbouring row, and that row's own total belongs here: two columns read one row apart.
    for (const j of [i - 1, i + 1]) {
      if (j < i || j >= lines.length || !bad[j]) continue; // each pair once, from its upper row
      if (abs(t - exp[j]!) <= ONE && abs(got[j]! - e) <= ONE) { flags.push({ kind: "column_misalignment", line: i, field: "total", from: l.total, suggested: lines[j].total, detail: `Lines ${Math.min(i, j) + 1} and ${Math.max(i, j) + 1}: each total matches the other row's quantity × price, so the total column looks shifted by one row.` }); return; }
    }
  });
  // 3. The printed total against the lines, when the whole figure is a decimal slip.
  if (doc?.total !== undefined && doc.expectedTotal !== undefined) {
    const t = minor(doc.total, currency), n = minor(doc.expectedTotal, currency);
    if (t !== null && n !== null && abs(t - n) > ONE) {
      for (const k of SHIFTS) {
        const alt = shift(doc.total, k);
        if (alt !== null && abs(toMinor(alt, currency) - n) <= ONE) { flags.push({ kind: "decimal_shift", line: null, field: "total", from: doc.total, suggested: alt, detail: `The total balances with the lines if it is ${alt}, not ${doc.total}.` }); break; }
      }
    }
  }
  return flags;
}

// --- carry-over across pages -------------------------------------------------------------------------------------------------------------------

export interface PageFigures { lineTotals: string[]; broughtForward?: string; carriedForward?: string }
export interface CarryIssue { page: number; kind: "brought_forward" | "carried_forward" | "first_page_brought_forward" | "subtotal" | "unreadable"; expected: string; stated: string }

/** Running total across pages. Each page's brought-forward must equal the running sum so far, each carried-forward the sum including its own lines, and the end the stated subtotal. */
export function carryoverCheck(pages: readonly PageFigures[], currency: string, statedSubtotal?: string): { ok: boolean; issues: CarryIssue[]; sum: string } {
  const issues: CarryIssue[] = [], f = (n: bigint) => fromMinor(n, currency);
  let run = ZERO;
  pages.forEach((p, idx) => {
    const page = idx + 1;
    const bf = p.broughtForward === undefined ? undefined : minor(p.broughtForward, currency);
    if (bf === null) issues.push({ page, kind: "unreadable", expected: f(run), stated: p.broughtForward! });
    else if (bf !== undefined && bf !== run) issues.push({ page, kind: idx === 0 ? "first_page_brought_forward" : "brought_forward", expected: f(run), stated: p.broughtForward! });
    for (const t of p.lineTotals) { const m = minor(t, currency); if (m === null) issues.push({ page, kind: "unreadable", expected: "", stated: t }); else run += m; }
    const cf = p.carriedForward === undefined ? undefined : minor(p.carriedForward, currency);
    if (cf === null) issues.push({ page, kind: "unreadable", expected: f(run), stated: p.carriedForward! });
    else if (cf !== undefined) { if (cf !== run) issues.push({ page, kind: "carried_forward", expected: f(run), stated: p.carriedForward! }); run = cf; } // trust the page's own carry forward for the next page's check, so one slip is reported once
  });
  if (statedSubtotal !== undefined) { const s = minor(statedSubtotal, currency); if (s === null || s !== run) issues.push({ page: pages.length, kind: "subtotal", expected: f(run), stated: statedSubtotal }); }
  return { ok: issues.length === 0, issues, sum: f(run) };
}

const AMOUNT = "([-(]?[\\d][\\d.,'\\u00a0 ]*\\d\\)?)";
const CARRIED = new RegExp(`(?:carried\\s+forward|carry\\s+forward|c\\/f|übertrag\\s+(?:auf|zu)|à\\s+reporter|overdracht\\s+naar|a\\s+riportare|suma\\s+y\\s+sigue)(?:\\s*(?:seite|page|pagina|pag\\.?|blz\\.?|p\\.)\\s*\\d+)?[^\\d\\n-]*${AMOUNT}`, "i");
const BROUGHT = new RegExp(`(?:brought\\s+forward|b\\/f|übertrag\\s+(?:von|vortrag)|report\\s+précédent|overdracht\\s+van|riporto|suma\\s+anterior)(?:\\s*(?:seite|page|pagina|pag\\.?|blz\\.?|p\\.)\\s*\\d+)?[^\\d\\n-]*${AMOUNT}`, "i");

/** Brought-forward / carried-forward figures printed on one page, in the usual English, German, French, Dutch, Italian and Spanish wordings. Absent when the page prints none. */
export function extractCarry(pageText: string, locale?: NumberLocale): Pick<PageFigures, "broughtForward" | "carriedForward"> {
  const read = (re: RegExp) => { const m = re.exec(pageText); const v = m ? parseLocaleAmount(m[1].replace(/^\(|\)$/g, "").trim(), locale, "decimal") : null; return v ?? undefined; };
  return { broughtForward: read(BROUGHT), carriedForward: read(CARRIED) };
}

// --- two reads must agree ----------------------------------------------------------------------------------------------------------------------

export interface Disagreement { field: string; first: string; second: string }
export interface DualPass { status: "agree" | "needs_review"; disagreements: Disagreement[] }

const same = (a: string, b: string): boolean => {
  const x = parseExact(a), y = parseExact(b);
  if (!x || !y) return a.trim() === b.trim() && !!a.trim() || (!a.trim() && !b.trim());
  const s = Math.max(x.scale, y.scale);
  return x.n * BigInt(10) ** BigInt(s - x.scale) === y.n * BigInt(10) ** BigInt(s - y.scale);
};

/** Compares two independent reads number by number. "5" and "5.00" agree; every other difference, including a figure one pass could not read, is a disagreement. */
export function dualPassAgreement(a: ExtractedInvoice, b: ExtractedInvoice): DualPass {
  const out: Disagreement[] = [];
  const cmp = (field: string, x: string | undefined, y: string | undefined) => { if (!same(x ?? "", y ?? "")) out.push({ field, first: x ?? "", second: y ?? "" }); };
  if (a.currency !== b.currency) out.push({ field: "currency", first: a.currency, second: b.currency });
  cmp("subtotal", a.subtotal, b.subtotal); cmp("total", a.total, b.total);
  // A figure a bill does not print (discounts, fees, tax) reads as "" in one pass and "0" in another: the same thing.
  (["discounts", "fees", "taxAmount"] as const).forEach((k) => cmp(k, a[k]?.trim() ? a[k] : "0", b[k]?.trim() ? b[k] : "0"));
  if (a.lines.length !== b.lines.length) out.push({ field: "lines", first: String(a.lines.length), second: String(b.lines.length) });
  else a.lines.forEach((l, i) => (["quantity", "unitPrice", "total"] as const).forEach((k) => cmp(`lines[${i}].${k}`, l[k], b.lines[i][k])));
  return { status: out.length ? "needs_review" : "agree", disagreements: out };
}

/** Marks the first read as needing review when the two passes disagree: the figures are kept as read, the total is flagged low-confidence and the notes say which fields differ. */
export function applyDualPass(a: ExtractedInvoice, b: ExtractedInvoice): ExtractedInvoice {
  const r = dualPassAgreement(a, b);
  if (r.status === "agree") return a;
  const names = r.disagreements.slice(0, 6).map((d) => d.field).join(", ") + (r.disagreements.length > 6 ? ` and ${r.disagreements.length - 6} more` : "");
  return { ...a, lowConfidence: [...new Set([...a.lowConfidence, "total" as FieldKey])], notes: [...(a.notes ?? []), `needs_review: two reads of this document disagree on ${names}. Check these against the original before continuing.`] };
}
