import { statutoryBikMaxEur } from "../audit/wki-staircase";
import { D, Decimal } from "../audit/money";
import { INTEREST_DATA, lookupYear } from "../rules-data";

/** One unpaid EUR consumer bill. `disputed` is the part to hold back: said to be wrong, or not yet safe to pay. */
export interface CashBill { id: string; label: string; amount: string; disputed: string; dueDate: string }
export interface Share { id: string; label: string; pay: string; unpaid: string; held: string }
export interface Split {
  shares: Share[]; short: string; left: string;
  /** Most collection costs the unpaid, undisputed remainders could attract. */
  costRisk: string;
  /** 30 days of statutory interest on everything not paid, held parts included (owed if the dispute fails). */
  interest30: string; ratePct: number; rateStale: boolean;
}

/** Above this the best set is not searched for; smallest bills are paid first. */
const EXACT_LIMIT = 12; // 4,096 sets, about 0.1 s; 16 took over a second on a laptop
const costOf = (r: Decimal) => (r.gt(0) ? statutoryBikMaxEur(r) : D(0));

/**
 * Which bills to pay with limited cash. Statutory interest is the same percentage on every consumer debt, so the split cannot
 * change it; what it can change is collection costs, which have a €40 floor per bill. So the shortfall is pushed into as few,
 * and as cheap, bills as possible. Disputed parts are never paid from this.
 */
export interface PayRow { id: string; label: string; amount: string; /** Open findings on the bill. */ exposure: string; /** Still outstanding on its dispute case. */ claimed: string; /** Changed bank details, timing or medical check, or not audited: pay none of it yet. */ blocked: boolean; /** A re-sent copy of a bill already listed. */ copy: boolean; dueDate: string; currency: string }

/** The pay-run rows that may compete for cash: euros, due within 30 days, each bill once, with what must be held back. */
export function cashBills(rows: PayRow[], today: string): CashBill[] {
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  return rows.filter((r) => !r.copy && r.currency === "EUR" && D(r.amount).gt(0) && (!r.dueDate || r.dueDate <= soon))
    .map((r) => ({ id: r.id, label: r.label, amount: r.amount, dueDate: r.dueDate, disputed: r.blocked ? r.amount : Decimal.max(D(r.exposure), D(r.claimed)).toFixed(2) }));
}

/** "1.250,50", "1250.50" and "1.000" (a thousand, the Dutch way) to a plain decimal; null if it is not an amount. */
export function readCash(text: string): string | null {
  let v = text.trim().replace(/[€\s]/g, "");
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(v)) v = v.replace(/\./g, "");
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(v)) v = v.replace(/,/g, "");
  v = v.replace(",", ".");
  return /^\d{1,12}(\.\d{1,2})?$/.test(v) ? v : null;
}

export function splitCash(bills: CashBill[], cash: string, today: string): Split {
  const items = bills.map((b) => {
    const amount = D(b.amount), held = Decimal.max(0, Decimal.min(amount, D(b.disputed)));
    return { ...b, held, due: amount.minus(held) };
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  const money = Decimal.max(0, D(cash));

  /** Pays `full` in whole, then the cash over goes to the one other bill where it lowers the cost most. */
  const evaluate = (full: Set<number>) => {
    let spare = money;
    for (const i of full) spare = spare.minus(items[i].due);
    if (spare.lt(0)) return null;
    let best = -1, gain = D(0);
    items.forEach((x, i) => {
      if (full.has(i) || spare.lte(0)) return;
      const g = costOf(x.due).minus(costOf(x.due.minus(Decimal.min(spare, x.due))));
      if (best < 0 || g.gt(gain)) { best = i; gain = g; }
    });
    const pay = items.map((x, i) => (full.has(i) ? x.due : i === best ? Decimal.min(spare, x.due) : D(0)));
    const cost = items.reduce((t, x, i) => t.plus(costOf(x.due.minus(pay[i]))), D(0));
    // Ties: the oldest bills first.
    const age = [...full].reduce((t, i) => t + 2 ** Math.max(0, Math.min(30, items.length - 1 - i)), 0);
    return { pay, cost, age };
  };

  let chosen = evaluate(new Set())!;
  if (items.length <= EXACT_LIMIT) {
    for (let mask = 1; mask < 2 ** items.length; mask++) {
      const r = evaluate(new Set(items.flatMap((_, i) => (mask & (1 << i) ? [i] : []))));
      if (r && (r.cost.lt(chosen.cost) || (r.cost.eq(chosen.cost) && r.age > chosen.age))) chosen = r;
    }
  } else {
    const full = new Set<number>(); let spare = money;
    for (const [x, i] of items.map((x, i) => [x, i] as const).sort(([a], [b]) => a.due.comparedTo(b.due))) if (x.due.lte(spare)) { full.add(i); spare = spare.minus(x.due); }
    chosen = evaluate(full)!;
  }

  const shares = items.map((x, i) => ({ id: x.id, label: x.label, pay: chosen.pay[i].toFixed(2), unpaid: x.due.minus(chosen.pay[i]).toFixed(2), held: x.held.toFixed(2) }));
  const paid = chosen.pay.reduce((t, p) => t.plus(p), D(0));
  const short = items.reduce((t, x) => t.plus(x.due), D(0)).minus(paid);
  const open = short.plus(items.reduce((t, x) => t.plus(x.held), D(0)));
  const year = parseInt(today.slice(0, 4), 10), rate = lookupYear(INTEREST_DATA, year);
  const ratePct = (rate.entry ?? INTEREST_DATA[0]).consumerPct;
  return { shares, short: short.toFixed(2), left: money.minus(paid).toFixed(2), costRisk: chosen.cost.toFixed(2), interest30: open.times(ratePct).div(100).times(30).div(365).toFixed(2), ratePct, rateStale: rate.stale || !rate.entry };
}
