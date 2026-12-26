/**
 * How much to keep in the current account. The buffer is the most that ever fell due within one transfer delay (the time it takes
 * to move money back from savings). The top-up size is Baumol–Tobin: sqrt(2 × yearly outflow × fee per transfer ÷ interest rate).
 * Based only on the bills saved here, so it cannot promise a debit never bounces.
 */
import { D, Decimal, str2 } from "../audit/money";
import { parseISO } from "../audit/normalize";
import { dedupeCopies } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { Currency, Invoice, ISODate } from "../types";

const DAY = 86_400_000;
export interface CashBuffer { bills: number; months: number; yearly: string; buffer: string; worstFrom: ISODate; topUp: string | null }

export function cashBuffer(invoices: Invoice[], currency: Currency, asOf: ISODate, opts: { delayDays: number; fee: string; ratePct: string }): CashBuffer | null {
  const now = parseISO(asOf);
  if (now === null) return null;
  const rows = dedupeCopies(invoices.filter((i) => !i.voided)).flatMap(({ invoice: i }) => {
    const t = parseISO(i.dueDate);
    return i.currency === currency && !i.isCredit && !i.voided && !isSimulated(i) && t !== null && t <= now && t > now - 365 * DAY && D(i.total).gt(0) ? [{ t, amount: D(i.total), date: i.dueDate }] : [];
  }).sort((a, b) => a.t - b.t);
  if (!rows.length) return null;
  const span = Math.max(30, Math.round((now - rows[0].t) / DAY) + 1);
  const window = Math.max(1, Math.round(opts.delayDays)) * DAY;
  let worst = D(0), worstFrom = rows[0].date;
  for (let i = 0; i < rows.length; i++) {
    let sum = D(0);
    for (let j = i; j < rows.length && rows[j].t < rows[i].t + window; j++) sum = sum.plus(rows[j].amount);
    if (sum.gt(worst)) { worst = sum; worstFrom = rows[i].date; }
  }
  const total = rows.reduce((s, r) => s.plus(r.amount), D(0));
  const yearly = total.times(365).div(span);
  const fee = D(opts.fee || "0"), rate = D(opts.ratePct || "0").div(100);
  const topUp = fee.gt(0) && rate.gt(0) ? str2(Decimal.sqrt(yearly.times(fee).times(2).div(rate))) : null; // free transfers: move money as needed
  return { bills: rows.length, months: Math.round(span / 30.4), yearly: str2(yearly), buffer: str2(worst), worstFrom, topUp };
}
