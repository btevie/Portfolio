import { DAY, parseISO } from "../normalize";

export interface DisputeRegime {
  id: string;
  label: string;
  kind: "carrier" | "tariff";
  days?: number;
  years?: number;
  /** Where the number usually comes from. These are defaults to confirm, never legal advice. */
  basis: string;
}

export const REGIMES: DisputeRegime[] = [
  { id: "carrier-60", label: "60-day carrier window", kind: "carrier", days: 60, basis: "Typical window to dispute a billed charge with a carrier or card issuer after the statement date (the US billing-error rule for card and open-end credit is 60 days). Your contract or country may differ." },
  { id: "carrier-90", label: "90-day carrier window", kind: "carrier", days: 90, basis: "A common contractual window at telecom and internet providers. Check your terms." },
  { id: "carrier-120", label: "120-day chargeback window", kind: "carrier", days: 120, basis: "Many card networks allow chargebacks for about 120 days from the transaction. Check your issuer." },
  { id: "tariff-3y", label: "3-year tariff lookback", kind: "tariff", years: 3, basis: "Several energy and water regulators let you reclaim a wrong tariff for multiple years. Confirm the period with your regulator or supplier." },
  { id: "tariff-6y", label: "6-year claim limit", kind: "tariff", years: 6, basis: "A general limit for contract claims in some places (for example England and Wales). Confirm for your country." },
];
export const regimeById = (id: string): DisputeRegime => REGIMES.find((r) => r.id === id) ?? REGIMES[0];

export type ClockStatus = "open" | "closing" | "urgent" | "expired";
export interface DisputeClock { regime: string; start: string; deadline: string; daysLeft: number; status: ClockStatus; badge: string }

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Calendar-correct "start + years" (29 February clamps to 28 February). */
function addYears(ms: number, years: number): number {
  const d = new Date(ms);
  const y = d.getUTCFullYear() + years, m = d.getUTCMonth(), day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(day, last));
}

export function badgeText(daysLeft: number): string {
  if (daysLeft < 0) { const a = -daysLeft; return a >= 365 ? `Closed ${Math.floor(a / 365)}y ago` : `Closed ${a}d ago`; }
  if (daysLeft === 0) return "Last day";
  if (daysLeft >= 365) { const y = Math.floor(daysLeft / 365), mo = Math.floor((daysLeft % 365) / 30); return mo ? `${y}y ${mo}mo left` : `${y}y left`; }
  if (daysLeft >= 90) return `${Math.floor(daysLeft / 30)} months left`;
  return `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`;
}

/** The deadline for disputing a bill dated `start`, counted in whole calendar days from `today`. Null when a date is unreadable. */
export function disputeClock(start: string, regime: DisputeRegime, today: string): DisputeClock | null {
  const s = parseISO(start), t = parseISO(today);
  if (s === null || t === null) return null;
  const end = regime.years !== undefined ? addYears(s, regime.years) : s + (regime.days ?? 0) * DAY;
  const daysLeft = Math.round((end - t) / DAY);
  const status: ClockStatus = daysLeft < 0 ? "expired" : daysLeft <= 7 ? "urgent" : daysLeft <= 30 ? "closing" : "open";
  return { regime: regime.id, start, deadline: iso(end), daysLeft, status, badge: badgeText(daysLeft) };
}
