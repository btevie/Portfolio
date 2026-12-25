import { isEarlier, priorInvoices } from "../audit/history";
import { D, formatMoney, str2 } from "../audit/money";
import { daysBetween, normalizeDescription, parseISO } from "../audit/normalize";
import { makeFinding } from "../audit/rules/util";
import { opposed } from "../audit/dupes/guards";
import type { AuditContext } from "../audit/types";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../types";

/** Disguised repeats (reworded lines at the same price) and one charge split into two new codes. */

const MONTH = /^(jan|feb|mar|mrt|apr|may|mei|jun|jul|aug|sep|oct|okt|nov|dec)[a-z]*$/;
/** "1e lijn", "2nd": ranking words that vendors add or drop freely. */
const ORDINAL = /^\d{1,2}(e|de|ste|st|nd|rd|th)$/;
/** "1e lijn" (first-line care) is a label on the service, not part of its name. */
const CARE_LINE = /\b(1e|eerste|2e|tweede) ?(lijn|lijns)\b|\beerstelijns\b/g;
const words = (s: string) => normalizeDescription(s).replace(CARE_LINE, " ").split(/\s+/).filter((w) => w && !ORDINAL.test(w));
/** Numbers, months and short labels tell two similar lines apart ("seat 2", "March", "Server B"). */
const marks = (w: string[]) => w.filter((x) => /\d/.test(x) || x.length === 1 || MONTH.test(x)).sort().join(" ");

export function levenshtein(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

const grams = (w: string[]) => w.flatMap((x) => { const p = ` ${x} `; return [x, ...Array.from({ length: p.length - 2 }, (_, i) => p.slice(i, i + 3))]; });

/** TF-IDF cosine over words and character trigrams; document frequencies come from `corpus`. */
export function cosine(a: string, b: string, corpus: string[]): number {
  const docs = [a, b, ...corpus].map((s) => new Set(grams(words(s))));
  const vec = (s: string) => {
    const v = new Map<string, number>();
    for (const g of grams(words(s))) v.set(g, (v.get(g) ?? 0) + 1);
    for (const [g, n] of v) v.set(g, n * (1 + Math.log(docs.length / docs.filter((d) => d.has(g)).length)));
    return v;
  };
  const x = vec(a), y = vec(b), norm = (v: Map<string, number>) => Math.sqrt([...v.values()].reduce((s, n) => s + n * n, 0));
  const dot = [...x].reduce((s, [g, n]) => s + n * (y.get(g) ?? 0), 0);
  return dot ? dot / (norm(x) * norm(y)) : 0;
}

/** Different wording that reads as the same service. Identical wording is left to the duplicate-line check. */
export function disguisedSame(a: string, b: string, corpus: string[] = []): boolean {
  if (normalizeDescription(a) === normalizeDescription(b)) return false;
  const x = words(a), y = words(b);
  if (!x.length || !y.length || marks(x) !== marks(y)) return false;
  const sx = [...x].sort().join(" "), sy = [...y].sort().join(" ");
  if (sx === sy) return true;
  const alike = (1 - levenshtein(sx, sy) / Math.max(sx.length, sy.length) >= 0.9 && Math.min(sx.length, sy.length) >= 10) || cosine(a, b, corpus) >= 0.82;
  return alike && !opposed(a, b); // asked last: most pairs are not alike at all
}

const itemCache = new WeakMap<Invoice, InvoiceLineItem[]>();
const items = (i: Invoice): InvoiceLineItem[] => itemCache.get(i) ?? (itemCache.set(i, i.lineItems.filter((l) => l.kind === "item" && D(l.total).gt(0))), itemCache.get(i)!);
/** A line's price as one comparable string ("5" and "5.00" give the same), worked out once: every later bill compares against it. */
const priceKeys = new WeakMap<InvoiceLineItem, string>();
const priceKey = (l: InvoiceLineItem): string => priceKeys.get(l) ?? (priceKeys.set(l, `${D(l.unitPrice).toString()}|${D(l.total).toString()}`), priceKeys.get(l)!);
const samePrice = (a: InvoiceLineItem, b: InvoiceLineItem) => priceKey(a) === priceKey(b);
const WINDOW_DAYS = 14;

export function disguisedDuplicateFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const t = parseISO(inv.date);
  if (t === null) return [];
  const m = (v: string) => formatMoney(v, inv.currency);
  const near = priorInvoices(inv, ctx).filter((o) => { const u = parseISO(o.date); return u !== null && isEarlier(o, inv) && Math.abs(daysBetween(u, t)) <= WINDOW_DAYS; });
  const mine = items(inv), out: AuditFinding[] = [];
  const corpus = [...mine, ...near.flatMap(items)].slice(0, 200).map((l) => l.description);
  mine.forEach((l, n) => {
    const here = mine.slice(0, n).find((k) => samePrice(k, l) && disguisedSame(k.description, l.description, corpus));
    let other: { line: InvoiceLineItem; where: string } | undefined = here && { line: here, where: "on this same bill" };
    for (const o of near) {
      if (other) break;
      const k = items(o).find((x) => samePrice(x, l) && disguisedSame(x.description, l.description, corpus));
      if (k) other = { line: k, where: `on ${o.number} (${o.date})` };
    }
    if (!other) return;
    out.push(makeFinding(inv, {
      ruleId: "duplicate_line", key: `disguised-${l.id}`, classification: "REVIEW_NEEDED", severity: "medium",
      title: `Same price, reworded: “${l.description}”`,
      explanation: `“${l.description}” reads like “${other.line.description}” ${other.where}, at the same ${m(l.total)}. It may be one service billed twice under two names.`,
      expected: "One charge for one service", actual: "Two near-identical charges", difference: m(l.total),
      evidence: [`This bill: ${l.description}, ${m(l.total)}`, `Other: ${other.line.description}, ${m(other.line.total)} ${other.where}`],
      confidence: "low", confidenceReason: "The wording is close and the price is identical, but that does not show the service was only delivered once.",
      uncertainty: "Two separate visits or orders can carry the same price and similar names.",
      recommendedAction: "Ask for the dates or records showing both were delivered.",
      amountAtRisk: str2(D(l.total)),
    }));
  });
  return out;
}

/** A line on the last bill has gone, and two lines never seen before add up to about the same or a little more. */
export function splitChargeFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const prior = priorInvoices(inv, ctx);
  if (!prior.length) return [];
  const last = prior[prior.length - 1], m = (v: string) => formatMoney(v, inv.currency);
  const now = items(inv), before = items(last), key = (l: InvoiceLineItem) => normalizeDescription(l.description);
  const present = new Set(now.map(key)), had = new Set(before.map(key));
  const added = now.filter((l) => !had.has(key(l)));
  if (added.length < 2) return [];
  let seen: Set<string> | undefined; // the whole history is only read once two lines really add up
  const isNew = (l: InvoiceLineItem) => !(seen ??= new Set(prior.flatMap((p) => items(p).map(key)))).has(key(l));
  for (const gone of before.filter((l) => !present.has(key(l))).slice(0, 20)) {
    const was = D(gone.total), stem = words(gone.description).filter((w) => w.length >= 4);
    // Both parts must still name the old service, or any two new products would match by their totals alone.
    const fresh = added.filter((l) => words(l.description).some((w) => stem.includes(w))).slice(0, 20);
    for (let i = 0; i < fresh.length; i++) for (let j = i + 1; j < fresh.length; j++) {
      const a = fresh[i], b = fresh[j], sum = D(a.total).plus(b.total);
      if (sum.lt(was.times("0.98")) || sum.gt(was.times("1.15")) || !isNew(a) || !isNew(b)) continue;
      const extra = sum.minus(was);
      return [makeFinding(inv, {
        ruleId: "duplicate_line", key: `splitcode-${a.id}`, classification: "REVIEW_NEEDED", severity: extra.gt(0) ? "medium" : "low",
        title: `One charge now billed as two: “${gone.description}”`,
        explanation: `${last.number} billed “${gone.description}” at ${m(gone.total)}. This bill has two new lines instead, “${a.description}” and “${b.description}”, totalling ${m(str2(sum))}.`,
        expected: m(gone.total), actual: m(str2(sum)), difference: formatMoney(str2(extra), inv.currency, { signed: true }),
        evidence: [`Before: ${gone.description}, ${m(gone.total)} on ${last.number}`, `Now: ${a.description}, ${m(a.total)}`, `Now: ${b.description}, ${m(b.total)}`],
        confidence: "low", confidenceReason: "The old line disappeared and two related new ones add up to about the same, which fits a split but does not prove one.",
        uncertainty: "A vendor may have changed its price list for a good reason.",
        recommendedAction: "Ask why the single charge became two and whether your agreed price still applies.",
        amountAtRisk: extra.gt(0) ? str2(extra) : "0.00",
      })];
    }
  }
  return [];
}
