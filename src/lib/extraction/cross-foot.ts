import type { Decimal } from "decimal.js";
import { D, str2 } from "../audit/money";
import { parseLocaleAmount, type NumberLocale } from "./locale";
import { variants } from "./ocr-arithmetic";
import type { ExtractedInvoice } from "./types";

/**
 * Exact-cent cross-footing: qty × unit price − discount + tax = line total, and the item lines add up to the subtotal.
 * When a figure does not foot, decide whether the bill was misread (one OCR character or decimal slip explains it, exactly) or the
 * vendor's own arithmetic is wrong (nothing but a real difference does). A repair is offered only when exactly one slip balances;
 * the person applies it. Pure and deterministic.
 */
export type FieldTag = "verified" | "check-decimal" | "wrapped-line" | "vendor-overcharge";
export const TAG_LABEL: Record<FieldTag, string> = { verified: "Verified", "check-decimal": "Check decimal", "wrapped-line": "Wrapped line", "vendor-overcharge": "Vendor math off" };
export type LineField = "quantity" | "unitPrice" | "total";

export interface CrossFootLine { description: string; quantity: string; unitPrice: string; total: string; kind?: string; /** Money amounts for this line, if the bill states them. */ discount?: string; tax?: string }
export interface Repair { line: number | null; field: LineField | "subtotal"; from: string; to: string; why: "digit" | "decimal" | "merge" }
export interface Diagnosis {
  kind: "ocr_glitch" | "vendor_overcharge" | "vendor_undercharge" | "wrapped_line";
  line: number | null; message: string;
  /** What the figures should be, and the gap, for vendor errors. */
  expected?: string; delta?: string;
  /** Present only when exactly one slip explains the mismatch. */
  repair?: Repair;
  /** More than one slip would fit: nothing is offered. */
  ambiguous?: boolean;
}
export interface CrossFootResult { tags: Record<string, FieldTag>; diagnoses: Diagnosis[]; balanced: boolean; repairs: Repair[] }

export const fieldKey = (line: number | null, field: string) => (line === null ? field : `l${line}.${field}`);
const CENT = D("0.005");
/** "25" and "25.00" are one candidate. */
const uniq = <T extends { field: string; value: string; line?: number | null }>(hits: T[]): T[] => { const seen = new Set<string>(); return hits.filter((h) => { const k = `${h.line ?? ""}.${h.field}.${D(h.value).toFixed()}`; return seen.has(k) ? false : (seen.add(k), true); }); };
/** Parses an amount; a leading minus (or the typographic one) or accounting brackets give a negative, so discount lines are read, not flagged. */
const num = (v: string | undefined, locale?: NumberLocale): Decimal | null => {
  const raw = (v ?? "").trim(), neg = /^[-\u2212]/.test(raw) || /^\(.*\)$/.test(raw);
  const s = parseLocaleAmount(raw.replace(/^[-\u2212(]\s*|\)$/g, ""), locale, "decimal");
  return s === null ? null : neg ? D(s).neg() : D(s);
};
const hasFigures = (l: CrossFootLine) => [l.quantity, l.unitPrice, l.total].some((v) => num(v) !== null);

/** The same digits with the decimal point moved one or two places. "12.70" -> "127", "1.27", "0.127", "1270". */
export function decimalShifts(v: string): string[] {
  const n = num(v);
  if (!n || n.lte(0)) return [];
  return [-2, -1, 1, 2].map((k) => n.times(D(10).pow(k)).toFixed()).filter((x) => x !== v && /^\d+(\.\d+)?$/.test(x));
}
const digitsOf = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");

function lineGap(q: Decimal, u: Decimal, t: Decimal, discount: Decimal, tax: Decimal): Decimal { return q.times(u).minus(discount).plus(tax).minus(t); }
const balancedGap = (g: Decimal) => g.abs().lte(CENT);

export function crossFoot(input: { lines: CrossFootLine[]; subtotal?: string }, locale?: NumberLocale): CrossFootResult {
  const tags: Record<string, FieldTag> = {}, diagnoses: Diagnosis[] = [], repairs: Repair[] = [];
  const { lines } = input;
  const subtotal = num(input.subtotal, locale);
  const items = lines.map((l, i) => ({ l, i })).filter((x) => (x.l.kind ?? "item") === "item" && num(x.l.total, locale) !== null);
  const itemSum = items.reduce((a, x) => a.plus(num(x.l.total, locale)!), D(0));
  // When the item totals already add up to the stated subtotal, the printed line totals are corroborated: a mismatch is then in qty or price, or the vendor's.
  const totalsCorroborated = subtotal !== null && balancedGap(itemSum.minus(subtotal));
  const wrapped = new Set<number>();
  let incomplete = false; // a missing figure means the equation was never checked, so it cannot certify the invoice

  lines.forEach((l, i) => {
    const next = lines[i + 1];
    // A description that wrapped: text with no figures, directly above figures with no real description.
    if (next && /\p{L}{3}/u.test(l.description) && !hasFigures(l) && hasFigures(next) && !/\p{L}{3}/u.test(next.description)) {
      wrapped.add(i); wrapped.add(i + 1);
      for (const f of ["quantity", "unitPrice", "total"] as const) { tags[fieldKey(i + 1, f)] = "wrapped-line"; }
      const repair: Repair = { line: i + 1, field: "total", from: next.description, to: `${l.description} ${next.description}`.trim(), why: "merge" };
      repairs.push(repair);
      diagnoses.push({ kind: "wrapped_line", line: i + 1, message: `Line ${i + 1} looks like the continuation of "${l.description}". Merge them so the figures belong to one item.`, repair });
    }
  });

  lines.forEach((l, i) => {
    if (wrapped.has(i)) return;
    const q = num(l.quantity, locale), u = num(l.unitPrice, locale), t = num(l.total, locale);
    if (!q || !u || !t) { incomplete = true; for (const f of ["quantity", "unitPrice", "total"] as const) if (num(l[f], locale) === null) tags[fieldKey(i, f)] = "check-decimal"; return; }
    const disc = num(l.discount, locale) ?? D(0), tax = num(l.tax, locale) ?? D(0);
    const gap = lineGap(q, u, t, disc, tax);
    const keys = (["quantity", "unitPrice", "total"] as const).map((f) => fieldKey(i, f));
    if (balancedGap(gap)) { keys.forEach((k) => { tags[k] = "verified"; }); return; }

    const hits: { field: LineField; value: string; why: "digit" | "decimal" }[] = [];
    const raw: Record<LineField, string> = { quantity: q.toFixed(), unitPrice: u.toFixed(), total: t.toFixed() };
    for (const f of ["quantity", "unitPrice", "total"] as const) {
      if (f === "total" && totalsCorroborated) continue;
      const pool = [...new Set([...variants(raw[f]), ...decimalShifts(raw[f])])];
      for (const v of pool) {
        const nq = f === "quantity" ? D(v) : q, nu = f === "unitPrice" ? D(v) : u, nt = f === "total" ? D(v) : t;
        if (balancedGap(lineGap(nq, nu, nt, disc, tax))) hits.push({ field: f, value: v, why: digitsOf(v) === digitsOf(raw[f]) ? "decimal" : "digit" });
      }
    }
    hits.splice(0, hits.length, ...uniq(hits));
    // A stated subtotal is a second witness: a candidate that also makes the item lines add up to it beats one that does not.
    if (hits.length > 1 && subtotal !== null) {
      const agree = hits.filter((h) => balancedGap((h.field === "total" ? itemSum.minus(t).plus(h.value) : itemSum).minus(subtotal)));
      if (agree.length && agree.length < hits.length) hits.splice(0, hits.length, ...agree);
    }
    if (hits.length === 1) {
      const h = hits[0], repair: Repair = { line: i, field: h.field, from: l[h.field], to: h.field === "total" ? str2(D(h.value)) : h.value, why: h.why };
      keys.forEach((k) => { tags[k] = "verified"; }); tags[fieldKey(i, h.field)] = "check-decimal";
      repairs.push(repair);
      diagnoses.push({ kind: "ocr_glitch", line: i, repair, message: `Line ${i + 1}: ${h.field === "unitPrice" ? "unit price" : h.field === "total" ? "line total" : "quantity"} ${l[h.field]} looks misread. ${h.why === "decimal" ? "Moving the decimal" : "Changing one character"} to ${repair.to} makes the line add up to the cent.` });
    } else if (hits.length > 1) {
      keys.forEach((k) => { tags[k] = "verified"; });
      for (const h of hits) tags[fieldKey(i, h.field)] = "check-decimal";
      diagnoses.push({ kind: "ocr_glitch", line: i, ambiguous: true, message: `Line ${i + 1} does not add up and more than one misread would explain it (${[...new Set(hits.map((h) => h.field))].join(", ")}). Check it against the original.` });
    } else {
      const expected = q.times(u).minus(disc).plus(tax), delta = t.minus(expected);
      keys.forEach((k) => { tags[k] = "vendor-overcharge"; });
      diagnoses.push({ kind: delta.gt(0) ? "vendor_overcharge" : "vendor_undercharge", line: i, expected: str2(expected), delta: str2(delta.abs()), message: `Line ${i + 1}: ${q.toFixed()} × ${u.toFixed()}${disc.gt(0) ? ` − ${disc.toFixed()}` : ""}${tax.gt(0) ? ` + ${tax.toFixed()}` : ""} is ${str2(expected)} but the bill says ${str2(t)}. No single misread explains it, so the gap of ${str2(delta.abs())} is the vendor's.` });
    }
  });

  // Item lines against the stated subtotal.
  if (subtotal !== null && items.length) {
    if (balancedGap(itemSum.minus(subtotal))) tags.subtotal = "verified";
    else {
      const hits: { line: number | null; field: "total" | "subtotal"; value: string; why: "digit" | "decimal" }[] = [];
      const tryValue = (cur: string, make: (v: string) => Decimal, line: number | null, field: "total" | "subtotal") => {
        for (const v of new Set([...variants(cur), ...decimalShifts(cur)])) if (balancedGap(make(v))) hits.push({ line, field, value: v, why: digitsOf(v) === digitsOf(cur) ? "decimal" : "digit" });
      };
      for (const x of items) {
        // Only a line that does not foot on its own may be blamed: changing a verified line would break its own equation.
        if (tags[fieldKey(x.i, "total")] === "verified") continue;
        const cur = num(x.l.total, locale)!.toFixed();
        tryValue(cur, (v) => itemSum.minus(cur).plus(v).minus(subtotal), x.i, "total");
      }
      tryValue(subtotal.toFixed(), (v) => itemSum.minus(v), null, "subtotal");
      hits.splice(0, hits.length, ...uniq(hits));
      if (hits.length === 1) {
        const h = hits[0], from = h.line === null ? input.subtotal ?? "" : lines[h.line].total, repair: Repair = { line: h.line, field: h.field, from, to: str2(D(h.value)), why: h.why };
        tags[fieldKey(h.line, h.field)] = "check-decimal"; repairs.push(repair);
        diagnoses.push({ kind: "ocr_glitch", line: h.line, repair, message: `The lines add up to ${str2(itemSum)} but the subtotal says ${str2(subtotal)}. Reading ${h.line === null ? "the subtotal" : `line ${h.line + 1}`} as ${repair.to} balances it to the cent.` });
      } else if (hits.length > 1) {
        tags.subtotal = "check-decimal";
        diagnoses.push({ kind: "ocr_glitch", line: null, ambiguous: true, message: `The lines add up to ${str2(itemSum)} but the subtotal says ${str2(subtotal)}, and more than one misread would explain it. Check the original.` });
      } else {
        const delta = subtotal.minus(itemSum);
        tags.subtotal = "vendor-overcharge";
        diagnoses.push({ kind: delta.gt(0) ? "vendor_overcharge" : "vendor_undercharge", line: null, expected: str2(itemSum), delta: str2(delta.abs()), message: `The lines add up to ${str2(itemSum)} but the subtotal says ${str2(subtotal)}. No single misread explains it, so the ${str2(delta.abs())} gap is the vendor's.` });
      }
    }
  }
  return { tags, diagnoses, balanced: diagnoses.length === 0 && !incomplete, repairs };
}

/** Applies one repair to an extracted invoice. Returns a new object. */
export function applyRepair(e: ExtractedInvoice, r: Repair): ExtractedInvoice {
  if (r.why === "merge" && r.line !== null) {
    const at = r.line, prev = e.lines[at - 1];
    return { ...e, lines: e.lines.flatMap((l, i) => (i === at - 1 ? [] : i === at ? [{ ...l, description: `${prev.description} ${l.description}`.trim() }] : [l])) };
  }
  if (r.field === "subtotal") return { ...e, subtotal: r.to };
  if (r.line === null) return e;
  return { ...e, lines: e.lines.map((l, i) => (i === r.line ? { ...l, [r.field]: r.to } : l)) };
}

/** Runs the solver on an extracted invoice. */
export const crossFootInvoice = (e: ExtractedInvoice, locale?: NumberLocale) => crossFoot({ lines: e.lines, subtotal: e.subtotalCalculated ? undefined : e.subtotal }, locale);

/** Tab/Enter navigation across fields: the next uncertain key after `current` in `dir`, or null. Wraps around only when `wrap` is set. */
export function nextUncertain(order: string[], uncertain: ReadonlySet<string>, current: string, dir: 1 | -1 = 1, wrap = false): string | null {
  const at = order.indexOf(current);
  for (let n = 1; n <= order.length; n++) {
    const j = at + dir * n;
    if (!wrap && (j < 0 || j >= order.length)) return null;
    const k = order[((j % order.length) + order.length) % order.length];
    if (k !== current && uncertain.has(k)) return k;
  }
  return null;
}
