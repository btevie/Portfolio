import { D, Decimal, round2 } from "./audit/money";

/** What every export says about itself. Kept in one place so the HTML packs and the CSV manifest cannot disagree. */
export const DOSSIER_META = { localFirst: true, feePercent: 0 } as const;

export interface TotalInput { label: string; currency: string; amount: string }
export interface ExactTotal { label: string; currency: string; /** Whole minor units (cents), as an integer string. */ cents: string; /** The same figure with two decimals, for reading. */ amount: string }

/** Whole cents as an exact integer Decimal (no floating point). */
const toCents = (a: string): Decimal => round2(D(a)).times(100);
const fmt = (c: Decimal): string => c.div(100).toFixed(2);

/** Sums per label and currency in integer cents: nothing is converted across currencies and nothing is rounded twice. */
export function exactTotals(items: TotalInput[]): ExactTotal[] {
  const sums = new Map<string, { label: string; currency: string; cents: Decimal }>();
  for (const i of items) {
    const k = `${i.label}\u0000${i.currency}`;
    const hit = sums.get(k);
    if (hit) hit.cents = hit.cents.plus(toCents(i.amount)); else sums.set(k, { label: i.label, currency: i.currency, cents: toCents(i.amount) });
  }
  return [...sums.values()].map((s) => ({ label: s.label, currency: s.currency, cents: s.cents.toFixed(0), amount: fmt(s.cents) }));
}

/** The provenance line printed at the foot of an exhibit pack. */
export function footerText(o: { redacted: boolean; totals?: ExactTotal[] }): string {
  const parts = [
    "Local-first: made on this device, nothing uploaded",
    `${DOSSIER_META.feePercent}% fee on anything you recover`,
    o.redacted ? "Redaction applied: names and numbers hidden" : "Redaction available: tick hide names and numbers",
  ];
  if (o.totals?.length) parts.push(`Exact totals: ${o.totals.map((t) => `${t.label} ${t.currency} ${t.amount}`).join("; ")}`);
  return parts.join(" · ");
}
