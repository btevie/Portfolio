/**
 * Multi-rate bills print a table of taxable amounts and tax per rate. This checks, to the minor unit, that the table is consistent
 * with itself, with the stated tax, and that the lines can be divided over its rates so every taxable amount comes out exactly.
 * It reports; it never changes a figure.
 */
import { exact, fromMinor, rescale, toMinor } from "./minor";
import { parseLocaleAmount, type NumberLocale } from "../extraction/locale";

export interface TaxBucket { /** Percent in hundredths: 2100 is 21%. */ rate: bigint; base?: bigint; tax?: bigint }
export interface BucketLine { total: string; taxRate?: string; kind?: string }
export interface BucketReport {
  status: "verified" | "mismatch" | "unchecked";
  /** What is off, in words for the review screen. */
  problems: string[];
}

const ZERO = BigInt(0);
const abs = (n: bigint) => (n < ZERO ? -n : n);
const RATE = /(?<![\d.,])(\d{1,2}(?:[.,]\d{1,2})?)\s?%/;
const MONEY = /(?<![\d.,])-?\d{1,3}(?:[.,' ]\d{3})*[.,]\d{2}(?![\d%]|[.,]\d)|(?<![\d.,])-?\d+[.,]\d{2}(?![\d%]|[.,]\d)/g;
const TAX_WORD = /\b(?:vat|btw|mwst|ust|tva|iva|gst|tax)\b/i;
/** Words that mark a single figure as the amount tax is worked out on. */
const BASE_LABEL = /\b(?:taxable|base|basis|grondslag|maatstaf|bemessungsgrundlage|netto\w*|net|excl\w*|exkl\w*|sub-?total|subtotaal|goods|services)\b|\bHT\b/i;
/** Names a tax class in a table row ("High 21% ..."), which is not a charge. */
const CLASS_WORD = /\b(?:hoog|laag|high|low|standard|reduced|zero|normal|erm[aä]ßigt|r[eé]duit|taux|tarief|rate)\b/gi;
/** A column header for a table whose rows give the rate without a percent sign. */
const HEADER = /^(?=.*\b(?:vat|btw|mwst|tax|tva)\b)(?=.*(?:%|\b(?:rate|tarief|satz|taux)\b))(?=.*\b(?:net|netto|base|basis|grondslag|taxable|amount|bedrag|over)\b)/i;

/** "100,-" and "€ 5.—" are whole amounts. */
const wholeAmounts = (row: string) => row.replace(/(\d)([.,])(?:-{1,2}|—|–)(?!\d)/g, "$1$200");

export const rateKey = (r: string): bigint => rescale(...exact(r.replace(",", ".")), 2);
export const rateText = (rate: bigint) => `${fromMinor(rate, "EUR").replace(/\.?0+$/, "")}%`;
/** base × rate, rounded half away from zero. */
export const taxOn = (base: bigint, rate: bigint): bigint => { const n = abs(base) * rate, q = (n + BigInt(5000)) / BigInt(10000); return base < ZERO ? -q : q; };

/** The printed tax table. A row counts when it names a rate and either a tax word or two amounts that fit that rate. */
export function readTaxBuckets(text: string, currency: string, locale?: NumberLocale): TaxBucket[] {
  const found = new Map<bigint, TaxBucket>();
  let underHeader = false;
  for (const line of text.split(/\r?\n/).slice(0, 600)) {
    const row = wholeAmounts(line);
    const printed = RATE.exec(row);
    const bare = underHeader && !printed ? /^\s*(?:[A-Z]\s+)?(\d{1,2}(?:[.,]\d{1,2})?)(?=\s)/.exec(row) : null;
    const r = printed ?? bare;
    if (!printed && HEADER.test(row)) { underHeader = true; continue; }
    if (underHeader && !r && row.trim()) underHeader = false;
    if (!r || row.length > 200 || /\b(?:incl|inclusief|discount|korting|interest|rente|late)\w*/i.test(row)) continue;
    const rest = row.replace(r[0], " ");
    const amounts = (rest.match(MONEY) ?? []).flatMap((m) => { const v = parseLocaleAmount(m.replace(/^-/, ""), locale); return v === null ? [] : [toMinor(v, currency)]; });
    if (!amounts.length || amounts.length > 3) continue;
    const rate = rateKey(r[1]), taxed = TAX_WORD.test(row), b = found.get(rate) ?? { rate };
    const sorted = [...amounts].sort((x, y) => (x > y ? -1 : x < y ? 1 : 0));
    if (amounts.length >= 2) {
      // Base and tax in either order; a third column is the gross.
      const pair = sorted.flatMap((base) => sorted.filter((t) => t !== base && abs(t - taxOn(base, rate)) <= BigInt(2)).map((tax) => ({ base, tax })))[0];
      // A row with words of its own that do not speak of tax is a charge that mentions a percentage.
      // A header row already says what the figures under it are; otherwise a row with its own words must speak of tax or a taxable amount.
      const tableRow = Boolean(bare) || taxed || /\b(?:taxable|basis|grondslag|maatstaf|bemessungsgrundlage)\b/i.test(row) || !/\p{L}{3}/u.test(rest.replace(CLASS_WORD, "").replace(/EUR|USD|GBP/g, ""));
      if (!tableRow) continue;
      if (pair) Object.assign(b, pair);
      // Figures that do not fit the rate are only taken as a wrong tax row when the row is plainly one.
      else if (amounts.length === 2 && /^\W*(?:vat|btw|mwst|ust|tva|iva|gst|tax|\d{1,2}(?:[.,]\d{1,2})?\s?%)/i.test(row) && sorted[1] * BigInt(2) < sorted[0]) Object.assign(b, { base: sorted[0], tax: sorted[1] });
      else continue;
    } else if (BASE_LABEL.test(row)) b.base = amounts[0];
    else if (taxed && !/\b(?:over|on|auf|sur|of|van het)\b/i.test(row)) b.tax = amounts[0];
    else continue;
    found.set(rate, b);
  }
  return [...found.values()].sort((a, b) => (a.rate < b.rate ? -1 : a.rate > b.rate ? 1 : 0));
}

/**
 * True when the bill prints tax rows for two or more rates and they could not be read into a table. Said to the person, so an
 * unchecked table is never taken for a checked one.
 */
export function unreadTaxTable(text: string, buckets: readonly TaxBucket[]): boolean {
  if (buckets.filter((b) => b.tax !== undefined).length >= 2) return false;
  const rates = new Set<bigint>();
  for (const line of text.split(/\r?\n/).slice(0, 600)) {
    const row = wholeAmounts(line), r = RATE.exec(row);
    if (r && row.length <= 200 && /^\W*(?:vat|btw|mwst|ust|tva|iva|gst|tax)\b/i.test(row) && new RegExp(MONEY.source).test(row.replace(r[0], " "))) rates.add(rateKey(r[1]));
  }
  return rates.size >= 2;
}

const MAX_STATES = 20_000;
/** Tax contained in a price that includes it. */
const taxWithin = (gross: bigint, rate: bigint): bigint => { const d = BigInt(10000) + rate, q = (abs(gross) * rate * BigInt(2) + d) / (d * BigInt(2)); return gross < ZERO ? -q : q; };

/**
 * Two rates and only the tax per rate printed (most till receipts): whether the lines can be divided so each rate's tax comes out.
 * Undefined when there are too many sums to try.
 */
function divideByTax(buckets: readonly TaxBucket[], lines: readonly BucketLine[], currency: string): boolean | undefined {
  const [a, b] = buckets, slack = BigInt(Math.max(1, Math.floor(lines.length / 2)));
  let fixedA = ZERO, fixedB = ZERO, freeTotal = ZERO;
  const reach = new Set<bigint>([ZERO]);
  for (const l of lines) {
    const v = toMinor(l.total, currency);
    if (l.taxRate !== undefined) { if (rateKey(l.taxRate) === a.rate) fixedA += v; else fixedB += v; continue; }
    freeTotal += v;
    for (const s of [...reach]) reach.add(s + v);
    if (reach.size > MAX_STATES) return undefined;
  }
  return [taxOn, taxWithin].some((of) => [...reach].some((s) => abs(of(fixedA + s, a.rate) - a.tax!) <= slack && abs(of(fixedB + freeTotal - s, b.rate) - b.tax!) <= slack));
}

/** Whether some of `amounts` add up to exactly `target`; returns their positions, null if none, undefined if too large to search. */
function pick(amounts: bigint[], target: bigint): number[] | null | undefined {
  let reach = new Map<bigint, number[]>([[ZERO, []]]);
  for (let i = 0; i < amounts.length; i++) {
    const next = new Map(reach);
    for (const [sum, used] of reach) { const s = sum + amounts[i]; if (!next.has(s)) next.set(s, [...used, i]); }
    if (next.size > MAX_STATES) return undefined;
    reach = next;
  }
  return reach.get(target) ?? null;
}

/** Can the free lines be divided so each rate gets exactly what it still needs? Undefined when the search is too large. */
function divide(free: bigint[], need: bigint[]): boolean | undefined {
  let steps = 0;
  const walk = (rows: bigint[], k: number): boolean | undefined => {
    if (k === need.length - 1) return rows.reduce((a, b) => a + b, ZERO) === need[k];
    if (rows.length > 40) return undefined;
    // Every subset with the right sum is tried, not just the first: the first may leave the next rate impossible.
    let unknown = false;
    const sums = new Set<string>();
    const choose = (from: number, sum: bigint, used: Set<number>): boolean => {
      if (++steps > 200_000) { unknown = true; return true; }
      if (from === rows.length) {
        if (sum !== need[k]) return false;
        const left = rows.filter((_, i) => !used.has(i)), key = [...left].sort().join(",");
        if (sums.has(key)) return false;
        sums.add(key);
        const r = walk(left, k + 1);
        if (r === undefined) unknown = true;
        return r === true;
      }
      used.add(from);
      if (choose(from + 1, sum + rows[from], used)) return true;
      used.delete(from);
      return choose(from + 1, sum, used);
    };
    if (need.length === 2) { const p = pick(rows, need[0]); return p === undefined ? undefined : p !== null && rows.reduce((a, b) => a + b, ZERO) - need[0] === need[1]; }
    if (rows.length > 18) return undefined;
    const ok = choose(0, ZERO, new Set());
    return unknown ? undefined : ok;
  };
  return need.length ? walk(free, 0) : free.length === 0;
}

export function checkTaxBuckets(buckets: readonly TaxBucket[], lines: readonly BucketLine[], opts: { currency: string; taxAmount?: string; discounts?: string; fees?: string }): BucketReport {
  const { currency } = opts, money = (n: bigint) => `${currency} ${fromMinor(n, currency)}`;
  const problems: string[] = [];
  if (buckets.length < 2) return { status: "unchecked", problems };
  for (const b of buckets) {
    if (b.base === undefined || b.tax === undefined) continue;
    // Tax rounded line by line may differ from tax on the sum by up to half a minor unit a line.
    const slack = BigInt(Math.floor(lines.length / 2));
    if (abs(b.tax - taxOn(b.base, b.rate)) > slack) problems.push(`The ${rateText(b.rate)} row shows ${money(b.tax)} tax on ${money(b.base)}; that rate gives ${money(taxOn(b.base, b.rate))}.`);
  }
  const stated = opts.taxAmount ? toMinor(opts.taxAmount, currency) : ZERO;
  if (stated !== ZERO && buckets.every((b) => b.tax !== undefined)) {
    const sum = buckets.reduce((a, b) => a + b.tax!, ZERO);
    if (sum !== stated) problems.push(`The tax rows add up to ${money(sum)}, but the bill's tax is ${money(stated)}.`);
  }
  // Lines are only divided over the rates when nothing sits between them and the taxable amounts.
  const discounted = opts.discounts ? toMinor(opts.discounts, currency) !== ZERO : false;
  const unlisted = opts.fees ? toMinor(opts.fees, currency) !== ZERO && !lines.some((l) => l.kind === "fee") : false;
  // One summary line cannot cover two rates, and a line with a rate the table does not print leaves nothing exact to test.
  const foreign = lines.some((l) => l.taxRate !== undefined && !buckets.some((b) => b.rate === rateKey(l.taxRate!)));
  const testable = !discounted && !unlisted && !foreign && lines.length >= buckets.length;
  if (testable && buckets.length === 2 && buckets.every((b) => b.base === undefined && b.tax !== undefined)) {
    const fits = divideByTax(buckets, lines, currency);
    if (fits === false) problems.push(`The lines cannot be divided over the tax rows: no split gives ${buckets.map((b) => `${money(b.tax!)} tax at ${rateText(b.rate)}`).join(" and ")}.`);
    return { status: problems.length ? "mismatch" : fits ? "verified" : "unchecked", problems };
  }
  if (!testable || !buckets.every((b) => b.base !== undefined && b.tax !== undefined)) return { status: problems.length ? "mismatch" : "unchecked", problems };

  // Prices may be before tax (lines add to the base) or with tax included (lines add to base plus tax).
  const tries = [buckets.map((b) => b.base!), buckets.map((b) => b.base! + b.tax!)].map((targets) => {
    const need = [...targets], free: bigint[] = [];
    for (const l of lines) {
      const at = l.taxRate === undefined ? -1 : buckets.findIndex((b) => b.rate === rateKey(l.taxRate!));
      if (at < 0) free.push(toMinor(l.total, currency));
      else need[at] -= toMinor(l.total, currency);
    }
    return divide(free, need);
  });
  if (tries.includes(true)) return { status: problems.length ? "mismatch" : "verified", problems };
  if (tries.includes(undefined)) return { status: problems.length ? "mismatch" : "unchecked", problems };
  problems.push(`The lines cannot be divided over the tax rows: no split gives ${buckets.map((b) => `${money(b.base!)} at ${rateText(b.rate)}`).join(" and ")}.`);
  return { status: "mismatch", problems };
}
