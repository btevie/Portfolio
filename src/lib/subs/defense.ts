import { parseISO } from "../audit/normalize";
import { railGuide, revocationNotice, schemeFor } from "../guard/rails";
import type { PlayContext } from "../parity/playbooks";
import type { ISODate, Rail as GuardRail } from "../types";
import { CADENCE_LABEL, type Sub } from "./engine";

const DAY = 86_400_000;
const days = (a: ISODate, b: ISODate) => Math.round(((parseISO(b) ?? 0) - (parseISO(a) ?? 0)) / DAY);
const cents = (n: number) => Math.round(n * 100);
const money2 = (c: number) => (c / 100).toFixed(2);
const live = (s: Sub) => s.mark !== "cancelled" && !s.lapsed && !s.paused;

/* ---------- 1. Renewal airlock: the 72 hours before a charge ---------- */
export const AIRLOCK_DAYS = 3;
export interface Airlock { charge: ISODate; hoursLeft: number; cutoff: ISODate; cutoffPassed: boolean; cutoffInDays: number; window: string; rail?: Sub["rail"] }

/** A live plan whose charge date is within 72 hours (whole days: the charge date itself counts as day 0). */
export function airlockOf(s: Sub, asOf: ISODate): Airlock | null {
  if (!live(s)) return null;
  const left = days(asOf, s.nextDate);
  if (left < 0 || left > AIRLOCK_DAYS) return null;
  const cutoffInDays = days(asOf, s.cutoffDate);
  const cutoffPassed = cutoffInDays < 0;
  return {
    charge: s.nextDate, hoursLeft: left * 24, cutoff: s.cutoffDate, cutoffPassed, cutoffInDays, rail: s.rail,
    window: cutoffPassed ? `The ${s.noticeDays}-day notice window closed on ${s.cutoffDate}. Stop the charge at its source before ${s.nextDate}, or ask for a refund after.`
      : `Cancel by ${s.cutoffDate} (${cutoffInDays === 0 ? "today" : `${cutoffInDays} day${cutoffInDays === 1 ? "" : "s"}`}) to avoid the ${s.nextDate} charge.`,
  };
}
export const airlocks = (subs: Sub[], asOf: ISODate) => subs.map((s) => ({ sub: s, lock: airlockOf(s, asOf) })).filter((x): x is { sub: Sub; lock: Airlock } => x.lock !== null).sort((a, b) => a.lock.charge.localeCompare(b.lock.charge));

export interface Kit { title: string; steps: string[]; letter: string; windowDays: number; chargeback: string }
const GUARD_RAIL: Record<NonNullable<Sub["rail"]>, GuardRail> = { Card: "card", "SEPA / Direct Debit": "direct_debit", PayPal: "paypal", "App Store": "apple" };
/** Stop-renewal steps and a written notice for how the plan is paid. Delegates to the guard module's rail guides, so there is one source of truth. Not legal advice: terms differ. */
export function revocationKit(s: Sub, sender: string, asOf: ISODate): Kit {
  const rail: GuardRail = s.rail === "App Store" && /google/i.test(`${s.railLabel ?? ""} ${s.name}`) ? "google" : s.rail ? GUARD_RAIL[s.rail] : "other";
  const g = railGuide(rail, s.name, s.currency);
  return {
    title: rail === "direct_debit" ? `${schemeFor(s.currency) === "sepa" ? "SEPA" : "Direct-debit"} revocation kit` : "Stop-renewal kit", steps: [...g.cancel, ...g.revoke], windowDays: g.windowDays, chargeback: g.chargeback,
    letter: revocationNotice({ rail, name: s.name, sender, date: s.nextDate < asOf ? asOf : s.nextDate, amount: s.amount.toFixed(2), currency: s.currency }),
  };
}

/* ---------- 2. Cost per use ---------- */
export type Usage = "daily" | "weekly" | "monthly" | "unused";
export const USAGE_LABEL: Record<Usage, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", unused: "Unused 60d+" };
export const USES_PER_MONTH: Record<Usage, number> = { daily: 30, weekly: 52 / 12, monthly: 1, unused: 0 };
/** Above this cost per use the plan counts as low value. A rule of thumb in the plan's own currency, not a judgement of the service. */
export const LOW_VALUE_PER_USE = 5;

export function costPerUse(s: Sub): { perUse: number | null; usesPerYear: number } | null {
  if (!s.usage) return null;
  const perMonth = USES_PER_MONTH[s.usage];
  if (perMonth === 0) return { perUse: null, usesPerYear: 0 };
  return { perUse: Math.round(cents(s.monthly) / perMonth) / 100, usesPerYear: Math.round(perMonth * 12) };
}
export function isLowValue(s: Sub): boolean {
  if (!live(s) || !s.usage) return false;
  const c = costPerUse(s);
  return s.usage === "unused" || (c?.perUse != null && c.perUse >= LOW_VALUE_PER_USE);
}
export const usageText = (s: Sub, fmt: (n: number) => string): string | null => {
  const c = costPerUse(s);
  if (!c || !s.usage) return null;
  return c.perUse === null ? `Unused: ${fmt(s.yearly)} a year for nothing` : `${fmt(c.perUse)} per use, about ${c.usesPerYear} uses a year`;
};

/* ---------- 3. Annual arbitrage and overlaps ---------- */
export const MIN_CYCLES = 4;
/** Assumed annual-plan discount: two months free. Many vendors differ, so the figure is an estimate to check against their annual price. */
export const ANNUAL_FREE_MONTHS = 2;
export interface Arbitrage { sub: Sub; cycles: number; saveYearly: number; caution: boolean; reason: string }

export function annualArbitrage(subs: Sub[], asOf: ISODate): Arbitrage[] {
  const out: Arbitrage[] = [];
  for (const s of subs) {
    if (!live(s) || s.cadence !== "monthly" || s.source !== "bills" || s.series.length < MIN_CYCLES) continue;
    const saveYearly = Math.round((cents(s.amount) * ANNUAL_FREE_MONTHS)) / 100;
    const recent = s.hike !== undefined && days(s.hike.startDate, asOf) <= 365;
    out.push({ sub: s, cycles: s.series.length, saveYearly, caution: recent,
      reason: recent ? `Raised its price on ${s.hike!.startDate}. Ask whether the annual price is locked before you prepay.` : `${s.series.length} monthly bills so far.` });
  }
  return out.sort((a, b) => b.saveYearly - a.saveYearly);
}

const FUNCTIONS: [string, RegExp][] = [
  ["Video streaming", /netflix|disney|hbo|\bmax\b|hulu|prime video|paramount|peacock|apple tv|videoland|viaplay/i],
  ["Music", /spotify|apple music|tidal|deezer|youtube music|qobuz/i],
  ["Cloud storage", /icloud|dropbox|google one|onedrive|\bbox\b|pcloud/i],
  ["Cloud and hosting", /cloud|hosting|vps|server|\baws\b|azure|digitalocean|hetzner/i],
  ["Team workspace", /workspace|notion|slack|teams|asana|trello|clickup/i],
  ["Mobile and broadband", /mobile|mobiel|telecom|broadband|internet|glasvezel|fib(re|er)/i],
];
export const functionOf = (s: Sub): string | null => FUNCTIONS.find(([, re]) => re.test(s.name))?.[0] ?? null;
export interface Overlap { group: string; currency: string; subs: Sub[]; combinedYearly: number }

/** Two or more live plans that do the same job. Possible, not confirmed: you may need both. */
export function overlapGroups(subs: Sub[]): Overlap[] {
  const by = new Map<string, Sub[]>();
  for (const s of subs) { const f = live(s) ? functionOf(s) : null; if (f) by.set(`${f}|${s.currency}`, [...(by.get(`${f}|${s.currency}`) ?? []), s]); }
  return [...by].filter(([, l]) => l.length >= 2).map(([k, l]) => ({ group: k.split("|")[0], currency: l[0].currency, subs: l, combinedYearly: l.reduce((a, s) => a + cents(s.yearly), 0) / 100 }))
    .sort((a, b) => b.combinedYearly - a.combinedYearly);
}

/* ---------- 4. Repeat offenders and the push-back ladder ---------- */
export interface HikeHistory { count12m: number; cumulativePct: number; from: number; to: number; offender: boolean; bills: { date: ISODate; amount: number }[] }

/** Price rises in the 12 months to `asOf`: how many, and the cumulative change from the price a year ago. */
export function hikeHistory(s: Sub, asOf: ISODate): HikeHistory | null {
  const start = new Date((parseISO(asOf) ?? 0) - 365 * DAY).toISOString().slice(0, 10);
  const all = s.series;
  const inWin = all.filter((p) => p.date >= start);
  if (!inWin.length) return null;
  const before = all.filter((p) => p.date < start).pop();
  const base = before ?? inWin[0];
  const seq = before ? [before, ...inWin] : inWin;
  let count = 0;
  for (let i = 1; i < seq.length; i++) if (cents(seq[i].amount) > cents(seq[i - 1].amount)) count++;
  const to = all[all.length - 1].amount;
  const pct = cents(base.amount) > 0 ? Math.round(((cents(to) - cents(base.amount)) / cents(base.amount)) * 1000) / 10 : 0;
  return { count12m: count, cumulativePct: count ? pct : 0, from: base.amount, to, offender: count >= 2, bills: seq.slice(-6) };
}

export type Tier = 1 | 2 | 3;
export const TIERS: { tier: Tier; label: string; hint: string }[] = [
  { tier: 1, label: "1. Friendly rate rollback", hint: "Ask politely for the old price and a credit." },
  { tier: 2, label: "2. Historical invoice leverage", hint: "Cite every bill and the cumulative rise." },
  { tier: 3, label: "3. Non-renewal and direct-debit revocation notice", hint: "State you will leave and stop the payment." },
];

/** The push-back letter for one rung of the ladder. Each rung keeps the exact old and new amounts. */
export function ladderContext(tier: Tier, s: Sub, sender: string, asOf: ISODate): PlayContext | null {
  const h = s.hike;
  if (!h) return null;
  const m = (n: number) => `${s.currency} ${n.toFixed(2)}`;
  const base = { kind: "price_increase" as const, category: s.category === "manual" ? ("subscription" as const) : s.category, vendorName: s.name, currency: s.currency, sender, amount: money2(cents(h.excess)) };
  const rollback = `My ${CADENCE_LABEL[s.cadence].toLowerCase()} charge rose from ${m(h.prior)} to ${m(h.current)} (+${h.pct}%), starting with the bill dated ${h.startDate}.`;
  if (tier === 1) return { ...base, detail: `${rollback} Since then I have paid ${h.cycles} bill${h.cycles === 1 ? "" : "s"} at the higher rate, ${m(h.excess)} more in total. I ask for a return to ${m(h.prior)} and a credit of ${m(h.excess)}.` };
  const hist = hikeHistory(s, asOf);
  if (tier === 2) {
    const lines = (hist?.bills ?? s.series.slice(-6)).map((b) => `${b.date}: ${m(b.amount)}`).join("; ");
    return { ...base, detail: `${rollback} My bills show: ${lines}. ${hist && hist.count12m > 1 ? `That is ${hist.count12m} price rises in 12 months, ${hist.cumulativePct}% in total. ` : ""}Please send the written notice and the contract term that allowed each rise, return the price to ${m(h.prior)}, and credit ${m(h.excess)}.` };
  }
  const debit = s.rail === "SEPA / Direct Debit";
  return { ...base, detail: `${rollback} I have asked for a return to ${m(h.prior)} and a credit of ${m(h.excess)}. If I do not have that in writing within 14 days, I will not renew after ${s.nextDate}${debit ? ` and I will instruct my bank to revoke the direct-debit authorisation for ${s.name}` : ""}. Please treat this as my notice of non-renewal unless the price is restored.` };
}
