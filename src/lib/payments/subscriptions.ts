import type { BankTx } from "./match";

/**
 * Recurring-charge finder for bank statements. Groups payments by payee, then looks for charges that rose
 * (robust MAD outlier for a sudden jump, Page's CUSUM for slow creep) or were taken twice in one month.
 * Everything is a suggestion to check against the bank's own records.
 */
export type LeakKind = "price_rise" | "double_charge";

export interface Subscription {
  key: string;
  name: string;
  months: number;
  /** Most recent monthly amount. */
  latest: number;
  /** Typical amount before any rise. */
  baseline: number;
  /** Annualised cost at the latest amount. */
  perYear: number;
  lastDate: string;
  series: { month: string; amount: number }[];
  leaks: { kind: LeakKind; detail: string; /** Money per year (rise) or the extra charge (double). */ impact: number }[];
}

/** Payee key: lower-case words only, dropping digits, dates, reference codes and bank boilerplate. */
export function payeeKey(description: string): string {
  const words = description.toLowerCase()
    .replace(/\b(sepa|incasso|doorlopende|machtiging|automatische|ideal|betaalautomaat|omschrijving|kenmerk|iban|bic|naam|nr|ref|pas|apple pay)\b/g, " ")
    .replace(/[^a-zÀ-ɏ ]+/g, " ").split(/\s+/).filter((w) => w.length > 1);
  return words.slice(0, 2).join(" ");
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r2 = (n: number) => Math.round(n * 100) / 100;

export function findSubscriptions(txs: BankTx[]): Subscription[] {
  const groups = new Map<string, BankTx[]>();
  for (const t of txs) {
    const key = payeeKey(t.description);
    if (key) groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const out: Subscription[] = [];
  for (const [key, list] of groups) {
    const byMonth = new Map<string, number[]>();
    for (const t of list) {
      const m = t.date.slice(0, 7);
      const amt = Math.abs(Number(t.amount));
      if (/^\d{4}-\d{2}$/.test(m) && Number.isFinite(amt) && amt > 0) byMonth.set(m, [...(byMonth.get(m) ?? []), amt]);
    }
    const months = [...byMonth.keys()].sort();
    if (months.length < 3) continue;
    // Recurring = most consecutive months present (allow one gap), not just three purchases at a shop.
    const idx = months.map((m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)));
    const gaps = idx.slice(1).map((v, i) => v - idx[i]);
    if (gaps.filter((g) => g === 1).length < Math.ceil(gaps.length * 0.6)) continue;

    const series = months.map((month) => ({ month, amount: r2(median(byMonth.get(month)!)) }));
    const leaks: Subscription["leaks"] = [];

    // Double charge: the same amount twice in one month, for a payee that is otherwise charged once.
    const singles = months.filter((m) => byMonth.get(m)!.length === 1).length;
    if (singles >= 2) {
      for (const m of months) {
        const a = byMonth.get(m)!;
        const dup = a.length >= 2 && a.some((x, i) => a.findIndex((y) => Math.abs(y - x) < 0.005) !== i);
        if (dup) leaks.push({ kind: "double_charge", detail: `Charged ${a.length} times in ${m}, normally once a month.`, impact: r2(median(a)) });
      }
    }

    // Price rise: baseline from the first 3 months; sudden jump (MAD) or sustained drift (CUSUM).
    const vals = series.map((s) => s.amount);
    const ref = vals.slice(0, 3);
    const mu0 = ref.reduce((a, b) => a + b, 0) / ref.length;
    const latest = vals[vals.length - 1];
    if (mu0 > 0 && vals.length >= 4) {
      const prior = vals.slice(0, -1);
      const med = median(prior);
      const mad = Math.max(1.4826 * median(prior.map((v) => Math.abs(v - med))), med * 0.015);
      const sudden = (latest - med) / mad > 3.5 && latest - med >= 0.5;
      const sigma0 = Math.max(Math.sqrt(ref.reduce((a, v) => a + (v - mu0) ** 2, 0) / (ref.length - 1)), mu0 * 0.015);
      let s = 0;
      for (let i = ref.length; i < vals.length; i++) s = Math.max(0, s + vals[i] - mu0 - 0.5 * sigma0);
      const drift = s > 4 * sigma0 && latest - mu0 >= 0.5;
      if (sudden || drift) {
        const pct = ((latest - mu0) / mu0) * 100;
        leaks.push({ kind: "price_rise", detail: `${sudden ? "Jumped" : "Crept up"} from about ${mu0.toFixed(2)} to ${latest.toFixed(2)} (+${pct.toFixed(0)}%).`, impact: r2((latest - mu0) * 12) });
      }
    }

    out.push({ key, name: key.replace(/\b\w/g, (c) => c.toUpperCase()), months: months.length, latest, baseline: r2(mu0), perYear: r2(latest * 12), lastDate: list.map((t) => t.date).sort().pop()!, series, leaks });
  }
  return out.sort((a, b) => b.leaks.length - a.leaks.length || b.perYear - a.perYear);
}
