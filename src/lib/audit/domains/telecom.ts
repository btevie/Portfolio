import { D } from "../money";
import { normalizeDescription } from "../normalize";
import { matchKey, PHONE } from "./key";
import { finding, fromCents, toCents, type DomainFinding } from "./types";

export interface TelecomLine { id: string; description: string; amount: string }

export interface TelecomPlan {
  includedGb: string;
  overageRatePerGb: string;
  /** The most the plan ever charges for overage in one cycle, if it has a cap. */
  overageCap?: string;
  roamingIncludedGb?: string;
  roamingRatePerGb?: string;
}

export interface TelecomContext {
  /** Numbers the customer cancelled or ported out (any format). */
  disconnectedLines?: string[];
  /** Numbers that are really on the account. When given, a billed number outside it is flagged. */
  activeLines?: string[];
  /** The customer owns their modem or router (bought, or the contract says no rental). */
  ownsEquipment?: boolean;
  /** Add-ons the customer actually has (names or codes, any case). When given, other add-ons are flagged. */
  activeAddons?: string[];
  plan?: TelecomPlan;
  usage?: { dataGb: string; roamingGb?: string };
  billedOverage?: string;
  billedRoaming?: string;
}

const digits = (s: string) => s.replace(/\D/g, "");
// Dates and money are not phone numbers: "2026-11-01 - 2026-11-30" has 16 digits in a row.
const lineNumbers = (text: string) => (text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").replace(/\d+[.,]\d{2}\b/g, " ").match(PHONE) ?? []).map(digits).filter((d) => d.length >= 7);
const sameNumber = (a: string, b: string) => { const x = digits(a), y = digits(b); const n = Math.min(x.length, y.length, 9); return n >= 7 && x.slice(-n) === y.slice(-n); };

const EQUIPMENT = /\b(modem|router|gateway|set[- ]?top box|cable box|wi-?fi (extender|pod)|equipment|cpe)\b[^|]*\b(rental|rent|lease|fee|charge)\b|\b(rental|lease)\b[^|]*\b(modem|router|gateway|equipment)\b/i;
const LEGACY = /\b(caller ?tunes?|ringback|ringtones?|premium sms|sms alerts?|directory listing|inside wire|wire maintenance|handset (protection|insurance)|device protection|legacy|grandfathered|classic (plan|add-?on)|discontinued|paper bill)\b/i;
const CODE = /\b(?:add-?on|feature|code|pkg|package)\s*[:#-]?\s*([A-Z]{1,4}[- ]?\d{2,5})\b/i;

const key = matchKey;

/** Ghost lines, equipment rental, legacy add-ons. Reads only the lines you give it. */
export function checkTelecomLines(lines: TelecomLine[], ctx: TelecomContext = {}): DomainFinding[] {
  const out: DomainFinding[] = [];
  const addons = (ctx.activeAddons ?? []).map((a) => normalizeDescription(a));
  for (const l of lines) {
    const amt = D(l.amount);
    if (amt.lte(0)) continue;
    const nums = lineNumbers(l.description);
    const dead = nums.find((n) => (ctx.disconnectedLines ?? []).some((d) => sameNumber(n, d)));
    if (dead) {
      out.push(finding({ id: `tel-ghost-${l.id}`, domain: "telecom", code: "ghost-line", severity: "high", title: "Billed for a line that was disconnected", detail: `"${l.description}" charges ${fromCents(toCents(amt))} for a number you cancelled or ported out.`, expected: "no charge", actual: fromCents(toCents(amt)), atRiskCents: toCents(amt), recurrenceKey: key(l.description) }));
      continue;
    }
    const stranger = ctx.activeLines?.length ? nums.find((n) => !ctx.activeLines!.some((a) => sameNumber(n, a))) : undefined;
    if (stranger) {
      out.push(finding({ id: `tel-unknown-${l.id}`, domain: "telecom", code: "unknown-line", severity: "medium", title: "Billed for a number that is not on your account", detail: `"${l.description}" names a number that is not one of your active lines.`, expected: "only your active lines", actual: fromCents(toCents(amt)), atRiskCents: toCents(amt), recurrenceKey: key(l.description) }));
      continue;
    }
    if (EQUIPMENT.test(l.description)) {
      const owns = ctx.ownsEquipment === true;
      out.push(finding({ id: `tel-equipment-${l.id}`, domain: "telecom", code: "equipment-rental", severity: owns ? "high" : "low", title: owns ? "Rental fee for equipment you own" : "Modem or router rental fee", detail: owns ? `"${l.description}" charges ${fromCents(toCents(amt))} although you told Overbill you own this equipment.` : `"${l.description}" is a monthly rental. Many customers pay for years for a device they could return or replace; ask what the buy-out price is.`, expected: owns ? "no rental" : "your call: rent or own", actual: fromCents(toCents(amt)), atRiskCents: owns ? toCents(amt) : 0, recurrenceKey: key(l.description) }));
      continue;
    }
    const code = CODE.exec(l.description)?.[1];
    const named = LEGACY.test(l.description);
    const listed = (c: string) => addons.some((a) => a.includes(normalizeDescription(c)) || normalizeDescription(l.description).includes(a));
    if (code ? !!ctx.activeAddons && !listed(code) : named && !listed(l.description)) {
      out.push(finding({ id: `tel-legacy-${l.id}`, domain: "telecom", code: "legacy-addon", severity: "medium", title: "Legacy add-on you may not have", detail: `"${l.description}" ${code ? `uses add-on code ${code.toUpperCase()}` : "looks like an old add-on"}${ctx.activeAddons ? " that is not in the add-ons you listed" : ""}. Ask when it was added and whether you agreed.`, expected: ctx.activeAddons ? "only the add-ons you listed" : "an add-on you chose", actual: fromCents(toCents(amt)), atRiskCents: toCents(amt), recurrenceKey: key(l.description) }));
    }
  }
  return out;
}

/** Overage charge recomputed from the plan and the usage. Catches wrong rates, ignored allowances, ignored caps and 1,000-vs-1,024 conversions. */
export function checkOverage(ctx: TelecomContext): DomainFinding[] {
  const { plan, usage } = ctx;
  if (!plan || !usage) return [];
  const out: DomainFinding[] = [];
  const one = (label: string, code: string, gb: string, included: string, rate: string, billed: string | undefined, cap?: string) => {
    if (billed === undefined) return;
    let exp = D(gb).minus(D(included)); exp = (exp.gt(0) ? exp : D(0)).times(D(rate));
    if (cap !== undefined && exp.gt(D(cap))) exp = D(cap);
    const diff = D(billed).minus(exp);
    if (diff.lt("0.01")) return;
    const unit = exp.gt(0) && D(billed).div(exp).minus("1.024").abs().lt("0.001");
    out.push(finding({ id: `tel-${code}`, domain: "telecom", code, severity: "high", title: `${label} is higher than your plan gives`, detail: `${gb} GB used, ${included} GB included, ${rate} per extra GB${cap !== undefined ? `, capped at ${cap}` : ""} gives ${fromCents(toCents(exp))}; the bill charges ${fromCents(toCents(D(billed)))}.${unit ? " The billed figure is 1.024 × the plan figure: the usage was converted with 1,024 MB per GB instead of 1,000." : ""}`, expected: fromCents(toCents(exp)), actual: fromCents(toCents(D(billed))), atRiskCents: toCents(diff) }));
  };
  one("Data overage", "data-overage", usage.dataGb, plan.includedGb, plan.overageRatePerGb, ctx.billedOverage, plan.overageCap);
  if (usage.roamingGb !== undefined && plan.roamingRatePerGb !== undefined) one("Roaming charge", "roaming-overage", usage.roamingGb, plan.roamingIncludedGb ?? "0", plan.roamingRatePerGb, ctx.billedRoaming);
  return out;
}

export const auditTelecom = (lines: TelecomLine[], ctx: TelecomContext = {}): DomainFinding[] => [...checkTelecomLines(lines, ctx), ...checkOverage(ctx)];
