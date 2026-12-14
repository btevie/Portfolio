import { formatMoney } from "./audit/money";

export interface SavingsInput { currency: string; recovered: string; flagged: string; billsChecked: number; casesRecovered: number }

/** The one line a savings card shows. Privacy: it only ever contains amounts and counts, never a vendor, invoice number or name. */
export function savingsHeadline(s: SavingsInput): { headline: string; sub: string; empty: boolean } {
  const rec = Number(s.recovered) || 0, flag = Number(s.flagged) || 0;
  if (s.billsChecked < 1 || (rec <= 0 && flag <= 0)) return { headline: "", sub: "", empty: true };
  const bills = `${s.billsChecked} bill${s.billsChecked === 1 ? "" : "s"}`;
  if (rec > 0) return { headline: `Overbill got me ${formatMoney(rec.toFixed(2), s.currency)} back`, sub: `${s.casesRecovered} refund${s.casesRecovered === 1 ? "" : "s"} across ${bills} · 100% locally in my browser`, empty: false };
  return { headline: `Overbill caught ${formatMoney(flag.toFixed(2), s.currency)} in possible billing errors`, sub: `across ${bills} · 100% locally in my browser`, empty: false };
}
