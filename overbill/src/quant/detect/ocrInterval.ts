/**
 * A figure read with look-alike characters ("18.5O", "1l.OO") has more than one possible value. These are the lowest and highest
 * readings under a fixed confusion table. It is a span of readings, not a statistical confidence interval.
 */
import { residualOf } from "../../lib/audit/verified";
import { currencyDigits, fromMinor, toMinor } from "../../lib/engine/minor";
import type { Invoice } from "../../lib/types";

export const CONFUSIONS: Record<string, string> = { O: "08", o: "0", l: "17", I: "17", "|": "17", S: "58", B: "83", Z: "27" };
const MAX_AMBIGUOUS = 6; // 2^6 readings at most
const TOKEN = /(?<![A-Za-z0-9])[0-9OolI|SBZ]+(?:[.,][0-9OolI|SBZ]+)*[.,][0-9OolI|SBZ]{2}(?![A-Za-z0-9])/g;

export interface Span { token: string; lowMinor: bigint; highMinor: bigint }

export function tokenSpan(token: string, currency: string): Span | null {
  if (!/\d/.test(token) || currencyDigits(currency) !== 2) return null;
  const at = [...token].flatMap((c, i) => (CONFUSIONS[c] ? [i] : []));
  if (!at.length || at.length > MAX_AMBIGUOUS) return null;
  let readings = [token];
  for (const i of at) readings = readings.flatMap((r) => [...CONFUSIONS[r[i]]].map((d) => r.slice(0, i) + d + r.slice(i + 1)));
  // The last separator is the decimal point; any earlier one groups thousands.
  const values = readings.map((r) => {
    const cut = Math.max(r.lastIndexOf("."), r.lastIndexOf(","));
    return toMinor(`${r.slice(0, cut).replace(/[.,]/g, "")}.${r.slice(cut + 1)}`, currency);
  });
  return { token, lowMinor: values.reduce((a, b) => (b < a ? b : a)), highMinor: values.reduce((a, b) => (b > a ? b : a)) };
}

const TOTAL_LINE = /\b(total|totaal|amount due|balance due|te betalen)\b/i;
const PART_TOTAL = /sub|tussen/i;

/** The last money figure on a line that was read with a look-alike character. */
const ambiguousToken = (line: string) => line.match(TOKEN)?.reverse().find((t) => /[OolI|SBZ]/.test(t) && /\d/.test(t));

/**
 * The printed lines that hold a look-alike figure, taken from the text before any repair: the total, and each item line found by its
 * description. Kept with the bill, because the repaired figure alone no longer shows there was any doubt.
 */
export function printedDoubts(rawText: string, descriptions: readonly string[]): { field: string; text: string }[] {
  const lines = rawText.split(/\r?\n/).filter((l) => l.length <= 300 && ambiguousToken(l));
  const total = [...lines].reverse().find((l) => TOTAL_LINE.test(l) && !PART_TOTAL.test(l));
  const out = total ? [{ field: "Total as printed", text: total.trim().slice(0, 160) }] : [];
  for (const [i, d] of descriptions.entries()) {
    const name = d.trim().toLowerCase(), hit = name.length >= 3 ? lines.find((l) => l !== total && l.toLowerCase().includes(name)) : undefined;
    if (hit && out.length < 7) out.push({ field: `Line ${i + 1} as printed`, text: hit.trim().slice(0, 160) });
  }
  return out;
}

export interface AmountRange { field: string; low: string; high: string; token: string }

/** The range for one stated figure, or null unless the stated figure is itself one of the readings of the printed token. */
function rangeFor(inv: Invoice, field: string, printed: string | undefined, figure: string): AmountRange | null {
  const token = printed ? ambiguousToken(printed) : undefined;
  const span = token ? tokenSpan(token, inv.currency) : null;
  if (!span) return null;
  const stated = toMinor(figure || "0", inv.currency);
  // A credit or discount is printed with its sign outside the token, so the readings are mirrored for it.
  const [low, high] = stated < BigInt(0) ? [-span.highMinor, -span.lowMinor] : [span.lowMinor, span.highMinor];
  if (stated < low || stated > high) return null; // a different figure on the same line
  return { field, low: fromMinor(low, inv.currency), high: fromMinor(high, inv.currency), token: span.token };
}

/** Every figure on a bill that could be read more than one way and that nobody has confirmed or typed. */
export function amountRanges(inv: Invoice): AmountRange[] {
  const residual = residualOf(inv);
  if (residual && inv.figuresConfirmed === residual.stamp) return [];
  const printed = (name: string) => inv.origin?.snippets.find((s) => s.field === name)?.text;
  // A field the reader doubted and the person has since confirmed is settled.
  const settled = (field: string) => !!inv.edits?.[field] || (!!inv.uncertainFields?.includes(field) && !inv.unconfirmedFields?.includes(field));
  const out = settled("total") ? [] : [rangeFor(inv, "total", printed("Total as printed"), inv.total)];
  for (const [i, l] of inv.lineItems.entries()) if (!inv.edits?.[`line:${l.id}:total`]) out.push(rangeFor(inv, `line ${i + 1}`, printed(`Line ${i + 1} as printed`), l.total));
  return out.filter((r): r is AmountRange => !!r);
}

export const totalRange = (inv: Invoice): AmountRange | null => amountRanges(inv).find((r) => r.field === "total") ?? null;
