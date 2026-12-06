import { D, Decimal, formatMoney, isValidDecimal, str2 } from "../audit/money";
import type { Currency } from "../types";

export type NegCategory = "internet" | "mobile" | "tv" | "insurance" | "saas";
export const NEG_CATEGORIES: { id: NegCategory; label: string; unit: string }[] = [
  { id: "internet", label: "Internet", unit: "month" }, { id: "mobile", label: "Mobile", unit: "month" }, { id: "tv", label: "TV", unit: "month" },
  { id: "insurance", label: "Insurance", unit: "month" }, { id: "saas", label: "Software / SaaS", unit: "month" },
];

export interface Negotiation { id: string; vendor: string; category: NegCategory; currency: string; oldMonthly: string; newMonthly: string; at: string }

/** Rocket Money's typical fee on a negotiated bill: 35% to 60% of the first year's savings. Overbill charges nothing. */
export const ROCKET_FEE = { low: "0.35", high: "0.60" } as const;

export function savings(oldMonthly: string, newMonthly: string) {
  if (!isValidDecimal(oldMonthly) || !isValidDecimal(newMonthly)) return { monthly: "0.00", yearly: "0.00", pct: 0, won: false };
  const o = D(oldMonthly), n = D(newMonthly), m = Decimal.max(o.minus(n), 0);
  return { monthly: str2(m), yearly: str2(m.times(12)), pct: o.gt(0) ? Math.round(m.div(o).times(1000).toNumber()) / 10 : 0, won: m.gt(0) };
}
export function feeSaved(oldMonthly: string, newMonthly: string) {
  const y = D(savings(oldMonthly, newMonthly).yearly);
  return { low: str2(y.times(ROCKET_FEE.low)), high: str2(y.times(ROCKET_FEE.high)), overbill: "0.00" };
}
/** Your gap to a competitor's offer. Positive means the competitor is cheaper. */
export function leverage(current: string, competitor: string) {
  if (!isValidDecimal(current) || !isValidDecimal(competitor)) return null;
  const c = D(current), k = D(competitor), gap = c.minus(k);
  return { monthly: str2(gap), yearly: str2(gap.times(12)), pct: c.gt(0) ? Math.round(gap.div(c).times(1000).toNumber()) / 10 : 0, cheaper: gap.gt(0) };
}

const VENDOR: [RegExp, string][] = [
  [/comcast|xfinity/i, "Ask for the loyalty or retention team, not general support. Mention you are comparing fiber and cable offers and ask what promotional rate they can apply."],
  [/spectrum|charter/i, "Say you are ready to cancel and ask for retention. Ask whether a new-customer promotion can be applied to your account, and whether any equipment fee can go."],
  [/verizon|at&t|\batt\b|t-?mobile|vodafone|kpn|odido|ziggo|o2|\bee\b|\bbt\b|orange|telekom/i, "Ask for retention or the loyalty team and name a specific competitor plan with its price. Ask whether an older plan, a multi-line or a SIM-only price applies to you."],
  [/sky|virgin|directv|dish|youtube ?tv|hulu|sling/i, "Ask which package changes or promotions reduce the monthly price. Check whether every channel or add-on is still in use, and say you will downgrade if you cannot get a better rate."],
  [/geico|progressive|allstate|state farm|aviva|allianz|axa|zilveren|cz|vgz|menzis|insurance|verzekering/i, "Ask for a policy review. Raise a higher deductible, bundling, a no-claims or loyalty discount, and compare a written quote from another insurer. Do not cut cover you rely on."],
  [/adobe|slack|zoom|atlassian|notion|github|salesforce|hubspot|dropbox|figma|canva|microsoft|google workspace/i, "Audit seats first and remove unused ones. Ask for the annual-prepay discount, a nonprofit or startup rate, or a downgrade to the plan you actually use. Vendors often discount to avoid a churn."],
];
export const vendorTip = (vendor: string, category: NegCategory) => VENDOR.find(([re]) => re.test(vendor))?.[1]
  ?? { internet: "Ask for the retention team and compare against a competitor's price for the same speed.", mobile: "Ask whether a cheaper plan with the same data, or a SIM-only deal, is available.", tv: "Ask which channels or add-ons you can drop to cut the price.", insurance: "Ask for a policy review and compare a written quote from another insurer.", saas: "Audit seats, then ask for an annual-prepay or downgrade discount." }[category];

export function retentionScript(a: { vendor: string; category: NegCategory; currency: string; current: string; competitor?: string; competitorName?: string; target?: string; sender?: string; billsOnFile?: number; since?: string; priorRate?: string; rateChangePct?: number; ratePeriod?: string }): string[] {
  const money = (v: string) => formatMoney(v, a.currency as Currency);
  const lv = a.competitor ? leverage(a.current, a.competitor) : null;
  const history = a.billsOnFile && a.since ? `Your bills on file go back to ${a.since} (${a.billsOnFile} bills).` : null;
  const rise = a.priorRate && a.rateChangePct !== undefined && a.rateChangePct > 0
    ? `The bill price on file rose from ${money(a.priorRate)} to ${money(a.current)} per ${a.ratePeriod ?? "billing cycle"} (+${a.rateChangePct}%). Could you explain when this changed and check whether a loyalty rate is available?`
    : null;
  return [
    `1. Open: "Hi, I am reviewing my ${a.vendor} bills. The ${NEG_CATEGORIES.find((c) => c.id === a.category)?.label.toLowerCase()} plan currently costs ${money(a.current)} a month. Can you take me to the retention or loyalty team?"`,
    ...(history ? [`2. History on file: "${history}"`] : []),
    ...(rise ? [`${history ? 3 : 2}. Rate change: "${rise}"`] : []),
    `${history || rise ? 4 : 2}. Ask: "${a.target ? `I would like to bring this down to ${money(a.target)} a month.` : "What is the best rate you can offer me today?"} Is there a current promotion or an older plan I qualify for?"`,
    lv?.cheaper ? `${history || rise ? 5 : 3}. Competitor baseline: "${a.competitorName || "Another provider"} offers the same for ${money(a.competitor!)} a month, which is ${money(lv.monthly)} (${lv.pct}%) less. I would rather stay if you can come close."` : `${history || rise ? 5 : 3}. Competitor baseline: "I am comparing offers from other providers and will switch if I cannot get a better price."`,
    `${history || rise ? 6 : 4}. Vendor tip: ${vendorTip(a.vendor, a.category)}`,
    `${history || rise ? 7 : 5}. If they say no: ask for a supervisor, or ask what it would take to keep you. Be polite and calm, then say you will think about it and call back. Do not accept a longer contract unless the saving is clear.`,
    `${history || rise ? 8 : 6}. Close: get the new monthly price, the contract length, any fee, and the date it starts. Ask for it in writing by email, and write the reference number down.`,
  ];
}

/** Fee range across every logged win in one currency (each win's first-year savings x 35% to x 60%). */
export function totalFeeSaved(list: Pick<Negotiation, "oldMonthly" | "newMonthly" | "currency">[], currency: string) {
  let low = D(0), high = D(0);
  for (const n of list) if (n.currency === currency) { const f = feeSaved(n.oldMonthly, n.newMonthly); low = low.plus(f.low); high = high.plus(f.high); }
  return { low: str2(low), high: str2(high) };
}
