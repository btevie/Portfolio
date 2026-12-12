import { D } from "@/lib/audit/money";
import type { Invoice } from "@/lib/types";

/**
 * Change from the oldest to the newest of a vendor's last `window` bills, e.g. "+12.4% over 7 bills". Computed on integer minor units
 * (BigInt, thousandths so 3-decimal currencies stay exact), rounded half away from zero to 0.1%. Null with fewer than 3 bills,
 * mixed currencies, a non-positive start, or a change under 0.1%.
 */
export function spendDrift(oldestFirst: readonly Pick<Invoice, "total" | "currency">[], window = 12): string | null {
  const s = oldestFirst.slice(-window);
  if (s.length < 3 || s.some((i) => i.currency !== s[0].currency)) return null;
  const units = (t: string) => BigInt(D(t).times(1000).toFixed(0));
  const first = units(s[0].total), d = units(s[s.length - 1].total) - first;
  if (first <= BigInt(0)) return null;
  const abs = d < BigInt(0) ? -d : d;
  const tenths = (abs * BigInt(2000) + first) / (first * BigInt(2));
  if (tenths === BigInt(0)) return null;
  return `${d < BigInt(0) ? "−" : "+"}${tenths / BigInt(10)}.${tenths % BigInt(10)}% over ${s.length} bills`;
}
