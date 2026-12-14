import { D, Decimal, isValidDecimal, str2 } from "../audit/money";
import type { Currency, TierSpec } from "../types";

/**
 * Same-tier guarantee: a cheaper bill is only a saving if you keep the same service for it.
 * Everything is exact-cent Decimal math. The headline (cut x 12) is shown next to the true figure, never instead of it.
 */
export type TierFlagKind = "speed" | "allowance" | "plan" | "plan_name" | "promo" | "price_up";
export interface TierFlag { kind: TierFlagKind; severity: "downgrade" | "caution"; text: string }

export interface TierInput {
  currency: Currency;
  baseMonthly: string;
  newMonthly: string;
  /** Price once the promo ends. Unknown: it goes back to the baseline price. */
  standardMonthly?: string;
  /** Months the new price lasts. Missing or 0: it is permanent. */
  promoMonths?: number;
  baseline?: TierSpec;
  offer?: TierSpec;
}

export interface TierResult {
  currency: Currency;
  /** What the offer looks like when read as a permanent cut: (base - new) x 12. */
  headlineAnnual: string;
  /** Cash difference per year, averaged over 24 months so a promo cliff counts. */
  netAnnual: string;
  /** Cash saved in the next 12 months. */
  firstYear: string;
  /** Per year once the promo is over. */
  steadyAnnual: string;
  /** Net per year after valuing a lost speed or allowance at the old price per unit. Equal to `netAnnual` when nothing was lost. */
  likeForLikeAnnual: string;
  /** The figure that may be counted as a saving: like-for-like when the tier dropped, never below zero. */
  countableAnnual: string;
  /** Headline minus the figure that may be counted. */
  inflatedBy: string;
  sameTier: boolean;
  verdict: "clean" | "caution" | "downgrade";
  flags: TierFlag[];
}

const HORIZON = 24;
const num = (v: string | undefined): Decimal | null => (v && isValidDecimal(v) && D(v).gt(0) ? D(v) : null);
/** Like `num`, but a stated zero is a real observation (a free price, an allowance of nothing), not a missing one. */
const numz = (v: string | undefined): Decimal | null => (v !== undefined && v !== "" && isValidDecimal(v) && D(v).gte(0) ? D(v) : null);
/** Words that rank a plan name. A name outside the list has no rank: it is flagged when it changes, never ranked. */
const RANK: [RegExp, number][] = [
  [/\b(free|basic|lite|light|starter|essential|mini|economy)\b/i, 1],
  [/\b(standard|plus|regular|core|classic)\b/i, 2],
  [/\b(pro|premium|family|advanced|extra)\b/i, 3],
  [/\b(ultimate|max|unlimited|business|enterprise|elite|platinum|gold)\b/i, 4],
];
export function planRank(name: string | undefined): number | null {
  if (!name) return null;
  for (const [re, n] of RANK) if (re.test(name)) return n;
  return null;
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const pctDown = (ratio: Decimal) => D(1).minus(ratio).times(100).toDecimalPlaces(0).toString();

/** Money over `HORIZON` months where the first `promo` months cost `pricePromo` and the rest `priceAfter`, as a saving against `base` per month. */
function averaged(base: Decimal, pricePromo: Decimal, priceAfter: Decimal, promo: number): { year: Decimal; first: Decimal; steady: Decimal } {
  const p = Math.min(Math.max(promo, 0), HORIZON);
  const total = base.minus(pricePromo).times(p).plus(base.minus(priceAfter).times(HORIZON - p));
  const first = base.minus(pricePromo).times(Math.min(p, 12)).plus(base.minus(priceAfter).times(12 - Math.min(p, 12)));
  return { year: total.div(HORIZON).times(12), first, steady: base.minus(priceAfter).times(12) };
}

export function evaluateTier(i: TierInput): TierResult {
  const base = D(i.baseMonthly), now = D(i.newMonthly);
  const promo = i.promoMonths && i.promoMonths > 0 && i.promoMonths <= 120 ? Math.floor(i.promoMonths) : 0;
  const after = promo ? (numz(i.standardMonthly) ?? base) : now;
  const flags: TierFlag[] = [];
  let value = D(1); // share of the old service still delivered; lowest of the measured ratios

  const b = i.baseline ?? {}, o = i.offer ?? {};
  const bSpeed = num(b.speedMbps), oSpeed = num(o.speedMbps);
  if (bSpeed && oSpeed && oSpeed.lt(bSpeed)) {
    const r = oSpeed.div(bSpeed);
    value = Decimal.min(value, r);
    flags.push({ kind: "speed", severity: "downgrade", text: `Speed drops ${pctDown(r)}%, from ${bSpeed} to ${oSpeed} Mbps.` });
  }
  const bAllow = b.unlimited ? null : num(b.allowance), oAllow = o.unlimited ? null : numz(o.allowance);
  if (b.unlimited && !o.unlimited && (oAllow || o.allowance !== undefined)) {
    flags.push({ kind: "allowance", severity: "downgrade", text: `"Unlimited" becomes a cap${oAllow ? ` of ${oAllow}` : ""}. The old plan had no cap.` });
    if (oAllow) value = Decimal.min(value, D(0));
  } else if (bAllow && oAllow && oAllow.lt(bAllow)) {
    const r = oAllow.div(bAllow);
    value = Decimal.min(value, r);
    flags.push({ kind: "allowance", severity: "downgrade", text: `Allowance drops ${pctDown(r)}%, from ${bAllow} to ${oAllow}.` });
  }
  const rb = planRank(b.plan), ro = planRank(o.plan);
  if (rb !== null && ro !== null && ro < rb) flags.push({ kind: "plan", severity: "downgrade", text: `Plan moves down from "${b.plan}" to "${o.plan}".` });
  else if (b.plan && o.plan && norm(b.plan) !== norm(o.plan) && (rb === null || ro === null || rb === ro)) flags.push({ kind: "plan_name", severity: "caution", text: `The plan name changed from "${b.plan}" to "${o.plan}". Ask in writing that it is the same service.` });

  if (promo) {
    const cliff = after.minus(now);
    flags.push({ kind: "promo", severity: "caution", text: cliff.gt(0)
      ? `The price lasts ${promo} month${promo === 1 ? "" : "s"}, then rises by ${str2(cliff)} a month${numz(i.standardMonthly) ? "" : " (back to the old price; the real price after the promo is unknown)"}.`
      : `The price lasts ${promo} month${promo === 1 ? "" : "s"}.` });
  }
  if (now.gt(base)) flags.push({ kind: "price_up", severity: "caution", text: `The new price is higher than the old one by ${str2(now.minus(base))} a month.` });

  const downgraded = flags.some((f) => f.severity === "downgrade");
  const headline = base.minus(now).times(12);
  const cash = averaged(base, now, after, promo || HORIZON);
  // A lost speed or allowance is priced at the old rate per unit: paying X for 50% of the service costs X / 0.5 for all of it.
  const hasValue = value.gt(0);
  const adj = hasValue ? averaged(base, now.div(value), after.div(value), promo || HORIZON).year : null;
  const likeForLike = value.eq(1) ? cash.year : adj;
  const countable = downgraded
    ? (likeForLike && likeForLike.gt(0) && value.lt(1) && !flags.some((f) => f.kind === "plan") ? likeForLike : D(0))
    : cash.year;
  const countableClamped = Decimal.max(countable, 0);

  return {
    currency: i.currency,
    headlineAnnual: str2(headline), netAnnual: str2(cash.year), firstYear: str2(cash.first), steadyAnnual: str2(cash.steady),
    likeForLikeAnnual: str2(likeForLike ?? D(0)), countableAnnual: str2(countableClamped), inflatedBy: str2(headline.minus(countableClamped)),
    sameTier: !downgraded, verdict: downgraded ? "downgrade" : flags.length ? "caution" : "clean", flags,
  };
}
