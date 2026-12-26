import { daysBetween, DAY, parseISO } from "../audit/normalize";
import { isSimulated } from "../evidence";
import type { AppState, Invoice, ISODate } from "../types";

export type Cadence = "monthly" | "quarterly" | "annual";
export const MONTHS: Record<Cadence, number> = { monthly: 1, quarterly: 3, annual: 12 };

export function detectCadence(dates: ISODate[]): Cadence | null {
  const t = [...new Set(dates)].map(parseISO).filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (t.length < 2) return null;
  const gaps = t.slice(1).map((x, i) => daysBetween(t[i], x)).sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  if (mid >= 26 && mid <= 35) return t.length >= 3 ? "monthly" : null;
  if (mid >= 82 && mid <= 100) return t.length >= 3 ? "quarterly" : null;
  return mid >= 350 && mid <= 380 ? "annual" : null;
}

/** Calendar-month addition that clamps to the last day of the target month. */
export function addMonths(date: ISODate, n: number): ISODate {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

export interface RadarItem {
  vendorId: string; vendorName: string; cadence: Cadence | null;
  nextBill: ISODate | null;
  renewalDate: ISODate | null;
  /** Last day to cancel or renegotiate. Only set when the user entered both renewal date and notice period. */
  deadline: ISODate | null;
  daysLeft: number | null;
}

export function renewalRadar(state: AppState, today: ISODate): RadarItem[] {
  const now = parseISO(today)!;
  return state.vendors.map((v) => {
    const bills: Invoice[] = state.invoices.filter((i) => i.vendorId === v.id && !i.isCredit && !isSimulated(i) && !i.voided);
    const cadence = detectCadence(bills.map((i) => i.date));
    let nextBill: ISODate | null = null;
    if (cadence) {
      const last = bills.map((i) => i.date).sort().at(-1)!;
      const next = addMonths(last, MONTHS[cadence]);
      if (parseISO(next)! >= now) nextBill = next; // a missed cycle is not guessed forward
    }
    const renewalDate = v.contract?.renewalDate && parseISO(v.contract.renewalDate)! >= now ? v.contract.renewalDate : null;
    const deadline = renewalDate && v.contract?.noticeDays !== undefined ? new Date(parseISO(renewalDate)! - v.contract.noticeDays * DAY).toISOString().slice(0, 10) : null;
    const target = deadline ?? renewalDate;
    return { vendorId: v.id, vendorName: v.name, cadence, nextBill, renewalDate, deadline, daysLeft: target ? daysBetween(now, parseISO(target)!) : null };
  }).filter((r) => r.cadence || r.renewalDate).sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
}
