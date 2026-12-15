import { D, Decimal, formatMoney, str2 } from "./audit/money";
import { normalizeDescription, normalizeVendor } from "./audit/normalize";
import { isEarlier } from "./audit/history";
import { ratesOn } from "./ledger/rates";
import type { ContractRate, Currency, Invoice, InvoiceLineItem } from "./types";

/** What a flagged line can be measured against. Each is exact arithmetic on figures the person already has; nothing is estimated. */
export type BaselineKind = "contract" | "prior" | "median";
export const BASELINE_LABEL: Record<BaselineKind, string> = { contract: "Contract rate", prior: "Prior invoice rate", median: "Historical median" };

export interface BaselineOption {
  kind: BaselineKind;
  label: string;
  /** Null when there is nothing to compare with; `why` says what is missing. */
  unitPrice: string | null;
  /** Billed unit price minus the baseline, signed. */
  delta: string | null;
  /** Percent over (+) or under (-) the baseline, one decimal. Null when the baseline is zero. */
  pct: string | null;
  /** Delta times the quantity billed: what the difference comes to on this line before tax. */
  onLine: string | null;
  /** Where the baseline comes from, or why it is missing. */
  source: string;
}

const MIN_MEDIAN_SAMPLES = 3;
const mid = (v: Decimal[]): Decimal => { const s = [...v].sort((a, b) => a.cmp(b)), m = s.length >> 1; return s.length % 2 ? s[m] : s[m - 1].plus(s[m]).div(2); };

function option(kind: BaselineKind, line: InvoiceLineItem, cur: Currency, base: Decimal | null, source: string): BaselineOption {
  if (!base) return { kind, label: BASELINE_LABEL[kind], unitPrice: null, delta: null, pct: null, onLine: null, source };
  const delta = D(line.unitPrice).minus(base);
  return {
    kind, label: BASELINE_LABEL[kind], source, unitPrice: str2(base),
    delta: formatMoney(delta, cur, { signed: true }),
    pct: base.isZero() ? null : delta.div(base).times(100).toDecimalPlaces(1).toFixed(1),
    onLine: formatMoney(delta.times(D(line.quantity)), cur, { signed: true }),
  };
}

/**
 * The three yardsticks for one flagged line: the rate you agreed, the same line on the most recent earlier bill, and the median of every earlier bill
 * for that line. Lines are matched by identical normalised description only (never paired by guess). All three always come back, so the drawer can say what is missing.
 */
export function compareBaselines(inv: Invoice, line: InvoiceLineItem, all: Invoice[], rates: ContractRate[]): BaselineOption[] {
  const cur = inv.currency, key = normalizeDescription(line.description), vendor = normalizeVendor(inv.vendorName);
  const rate = ratesOn(rates.filter((r) => r.vendorId === inv.vendorId && r.currency === cur), inv.date).find((r) => { const m = normalizeDescription(r.match); return m.length > 0 && key.includes(m); });
  const same = all
    .filter((o) => o.id !== inv.id && !o.isCredit && o.currency === cur && normalizeVendor(o.vendorName) === vendor && isEarlier(o, inv))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)
    .flatMap((o) => {
      // One sample per earlier bill. Several matching lines with different prices are ambiguous, so that bill is left out rather than counted more than once.
      const hits = o.lineItems.filter((l) => l.kind === line.kind && normalizeDescription(l.description) === key);
      return hits.length === 0 || new Set(hits.map((l) => D(l.unitPrice).toString())).size > 1 ? [] : [{ o, l: hits[0] }];
    });
  const last = same[same.length - 1];
  const prices = same.map((x) => D(x.l.unitPrice));
  return [
    option("contract", line, cur, rate ? D(rate.unitPrice) : null, rate ? `Agreed rate you entered: ${formatMoney(rate.unitPrice, cur)} per ${rate.unit}${rate.note ? ` (${rate.note})` : ""}` : "No agreed rate matches this line. Add one under the vendor to compare."),
    option("prior", line, cur, last ? D(last.l.unitPrice) : null, last ? `Invoice ${last.o.number} dated ${last.o.date}` : "No earlier bill has this line."),
    option("median", line, cur, prices.length >= MIN_MEDIAN_SAMPLES ? mid(prices) : null, prices.length >= MIN_MEDIAN_SAMPLES ? `Median of ${prices.length} earlier bills` : `Needs ${MIN_MEDIAN_SAMPLES} earlier bills with this line (have ${prices.length}).`),
  ];
}
