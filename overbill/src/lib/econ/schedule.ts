import { D, str2 } from "../audit/money";
import { statutoryBikMaxEur } from "../audit/wki-staircase";
import type { ISODate } from "../types";

/** Pays every bill on its due date; when cash before the next payday is short, a 0/1 knapsack picks the bills whose late cost would be highest. */
export interface Due { id: string; label: string; amount: string; dueDate: ISODate }
export interface Planned { id: string; label: string; amount: string; dueDate: ISODate; payOn: ISODate | null; late: boolean; lateCost: string }
export interface Plan { rows: Planned[]; shortfall: boolean; lateCost: string; lowest: string }



/** The payday (day of month, clamped to the month's length) strictly after `d`. */
export function nextPayday(d: ISODate, day: number): ISODate {
  const [y, m] = d.split("-").map(Number);
  for (let k = 0; ; k++) {
    const last = new Date(Date.UTC(y, m + k, 0)).getUTCDate();
    const p = new Date(Date.UTC(y, m - 1 + k, Math.min(day, last))).toISOString().slice(0, 10);
    if (p > d) return p;
  }
}

/** Indexes worth the most that fit in `capacity` cents. Weights round up to the DP step, so the pick never overspends. */
export function knapsack(weights: number[], values: number[], capacity: number): Set<number> {
  // When everything fits there is nothing to choose, and the coarser DP steps below must not leave a bill out.
  if (weights.reduce((a, w) => a + w, 0) <= capacity) return new Set(weights.map((_, i) => i));
  const step = Math.max(1, Math.ceil(capacity / 100_000)), cap = Math.floor(capacity / step);
  const best = new Float64Array(cap + 1), took = weights.map(() => new Uint8Array(cap + 1));
  weights.forEach((w0, i) => {
    const w = Math.ceil(w0 / step);
    for (let c = cap; c >= w; c--) if (best[c - w] + values[i] > best[c]) { best[c] = best[c - w] + values[i]; took[i][c] = 1; }
  });
  const picked = new Set<number>();
  for (let i = weights.length - 1, c = cap; i >= 0; i--) if (took[i][c]) { picked.add(i); c -= Math.ceil(weights[i] / step); }
  return picked;
}

export function schedulePayments(bills: Due[], opts: { today: ISODate; balance: string; payday: number; income: string }): Plan {
  const cents = (v: string) => D(v).times(100).round().toNumber();
  // The Dutch statutory maximum collection cost (minimum €40). For consumers it applies only after a 14-day notice, so this is the worst case.
  const cost = (b: Due) => statutoryBikMaxEur(D(b.amount));
  let cash = cents(opts.balance), from = opts.today, lowest = cash, waiting: Due[] = [];
  const rows: Planned[] = [], left = [...bills].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  for (let k = 0; k < 24 && (left.length || waiting.length); k++) {
    const next = nextPayday(from, opts.payday);
    const now = [...waiting];
    while (left.length && left[0].dueDate < next) now.push(left.shift()!);
    const picked = knapsack(now.map((b) => cents(b.amount)), now.map((b) => cost(b).toNumber() + Number(b.amount) / 1e7), Math.max(0, cash));
    waiting = [];
    now.forEach((b, i) => {
      if (!picked.has(i)) { waiting.push(b); return; }
      const payOn = b.dueDate > from ? b.dueDate : from, late = payOn > b.dueDate;
      rows.push({ ...b, payOn, late, lateCost: late ? str2(cost(b)) : "0.00" });
      cash -= cents(b.amount);
    });
    lowest = Math.min(lowest, cash);
    cash += cents(opts.income);
    from = next;
  }
  for (const b of [...waiting, ...left]) rows.push({ ...b, payOn: null, late: true, lateCost: str2(cost(b)) });
  rows.sort((a, b) => (a.payOn ?? "9999").localeCompare(b.payOn ?? "9999"));
  return { rows, shortfall: rows.some((r) => r.late && r.payOn !== opts.today), lateCost: str2(rows.reduce((s, r) => s.plus(r.lateCost), D(0))), lowest: str2(D(lowest).div(100)) };
}
