/**
 * Usage-tier, seat-jump and prepaid-allowance checks: a seat count that jumps without a record behind it, a charge relabelled as a
 * retroactive tier adjustment, and overage billed while a prepaid balance or credit bucket still has room.
 */
import { D } from "../audit/money";
import { earlierSameVendor } from "../audit/history";
import { normalizeDescription } from "../audit/normalize";
import { baseService } from "../domain/tariff-rules";
import { mulMinor } from "../engine/minor";
import type { AuditContext } from "../audit/types";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../types";
import { lineMinor, minor, nicheFinding, positive, show, type NicheFinding } from "./shared";

const SEAT = /\b(seats?|users?|licen[cs]es?|members?|agents?|devices?|subscribers?|editors?|workspaces?)\b/i;
const RETRO = /\b(retro(active(ly)?)?|back[- ]?(dated|billed|billing)|true[- ]?up|catch[- ]?up|re-?rat(ed|ing)|prior[- ]period|(tier|volume|plan) (adjustment|reset|repric\w+|true[- ]?up))\b/i;
const OVER = /\b(overage|over[- ]?limit|excess|(additional|extra) (usage|units|hours|credits)|pay[- ]as[- ]you[- ]go|on[- ]demand|beyond (your )?(plan|allowance|included))\b/i;

/** "1,234.50", "1.234,50", "12,5" and "40" as a plain decimal string, or null. */
export function plainNumber(raw: string): string | null {
  let t = raw.trim().replace(/\s+/g, "");
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (t.includes(",")) t = /,\d{3}$/.test(t) && !/^0,/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t) && !/^0\./.test(t)) t = t.replace(/\./g, ""); // "1.500" is a thousands group, as "1,500" is
  return /^\d{1,12}(\.\d{1,6})?$/.test(t) ? t : null;
}

const UNITS_LEFT = /(\d[\d.,]*)\s*(credits?|hours?|units?|minutes?|calls?)\s*(remaining|left|unused|available|in (your )?(bucket|balance))/i;
const MONEY_LEFT = /(?:prepaid|credit|retainer|block|unused|deposit)\s*(?:balance|remaining|left|available)?\D{0,14}?(\d[\d.,]*\d)/i;

export function usageFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const cur = inv.currency, terms = ctx.vendor?.contract?.niche?.usage ?? {};
  const past = earlierSameVendor(inv, ctx);
  const mk = (f: Omit<NicheFinding, "pack">) => out.push(nicheFinding(inv, { pack: "usage", ...f }));
  const items = inv.lineItems.filter((l) => l.kind !== "fee" && D(l.total).gt(0));

  // 1. A seat or licence count that jumps, with no usage record behind it.
  const jumpPct = terms.jumpPct ?? 50, jumpMin = terms.jumpMin ?? 3;
  const month = inv.date.slice(0, 7);
  for (const l of items) {
    if (!SEAT.test(l.description) || OVER.test(l.description) || RETRO.test(l.description)) continue;
    const base = baseService(l.description);
    let prev: InvoiceLineItem | undefined;
    for (let i = past.length - 1; i >= 0 && !prev; i--) prev = past[i].lineItems.find((x) => x.kind !== "fee" && baseService(x.description) === base && D(x.quantity).gt(0));
    if (!prev) continue;
    const q0 = D(prev.quantity), q1 = D(l.quantity);
    if (!(q1.minus(q0).gte(jumpMin) && q1.gte(q0.times(1 + jumpPct / 100)))) continue;
    const recorded = (ctx.vendor?.contract?.usage ?? []).filter((u) => u.month === month && normalizeDescription(l.description).includes(normalizeDescription(u.match))).reduce((m, u) => (D(u.quantity).gt(m) ? D(u.quantity) : m), D(0));
    const allowed = q0.gt(recorded) ? q0 : recorded;
    if (q1.lte(allowed)) continue;
    const extra = q1.minus(allowed);
    const risk = mulMinor(extra.toString(), l.unitPrice, cur);
    mk({ ruleId: "price_history", code: "seat-jump", lineId: l.id, title: `"${l.description}" jumped from ${q0.toString()} to ${q1.toString()}`, explanation: `The count rose by ${q1.minus(q0).toString()} (${q1.div(q0).minus(1).times(100).toDecimalPlaces(0).toString()}%) against the last bill${recorded.gt(0) ? ` and your usage record for ${month} says ${recorded.toString()}` : " and no usage record explains it"}. The ${extra.toString()} extra at ${l.unitPrice} each is ${show(risk, cur)}.`, expected: `${allowed.toString()} × ${l.unitPrice}`, actual: `${q1.toString()} × ${l.unitPrice}`, risk: positive(risk), evidence: [`Earlier bill ${past.find((p) => p.lineItems.includes(prev!))?.number ?? ""}: ${prev.quantity} × ${prev.unitPrice}`, `This bill "${l.description}": ${l.quantity} × ${l.unitPrice}`], confidence: recorded.gt(0) ? "high" : "medium", confidenceReason: recorded.gt(0) ? "Compared with the usage you recorded for the month." : "Seats can really be added; only the vendor's admin log can tell.", uncertainty: "Added seats, a new team or an annual true-up would explain a jump.", action: "Ask for the list of seats or users billed, and remove any that are not in use.", likely: recorded.gt(0) });
  }

  // 2. A charge relabelled as a retroactive tier or volume adjustment.
  if (!terms.retroactiveAllowed) for (const l of items) {
    if (!RETRO.test(l.description)) continue;
    const base = baseService(l.description);
    const prior = past.map((p) => p.lineItems.find((x) => x.kind !== "fee" && baseService(x.description) === base && !RETRO.test(x.description))).filter((x): x is InvoiceLineItem => !!x).pop();
    mk({ ruleId: "unexpected_fee", code: "retro-tier", lineId: l.id, title: `Retroactive tier charge: "${l.description}"`, explanation: `This line re-prices earlier use after the fact${prior ? `: the service was billed at ${prior.unitPrice} per unit before` : ""}. A volume tier normally applies from the moment it is reached, not back to the start of the period.`, expected: "Tier pricing applied going forward only", actual: show(lineMinor(l, cur), cur), risk: lineMinor(l, cur), evidence: [`Line "${l.description}": ${l.total}`, ...(prior ? [`Earlier price: ${prior.unitPrice} × ${prior.quantity}`] : [])], confidence: "low", confidenceReason: "Based on the wording of the line and earlier bills, not on a rule in your agreement.", uncertainty: "An agreement may allow a true-up. Switch this check off for the vendor in its terms if it does.", action: "Ask which clause of the agreement allows re-pricing earlier periods, and for the calculation." });
  }

  // 3. Overage billed while prepaid money or units are still unused.
  const text = inv.lineItems.map((l) => l.description).join("\n");
  const unitsMatch = UNITS_LEFT.exec(text), moneyMatch = MONEY_LEFT.exec(text);
  const balance = terms.prepaidBalance ?? (moneyMatch ? plainNumber(moneyMatch[1]) ?? undefined : undefined);
  const units = terms.prepaidUnits ?? (unitsMatch ? plainNumber(unitsMatch[1]) ?? undefined : undefined);
  for (const l of items) {
    if (!OVER.test(l.description)) continue;
    const billed = lineMinor(l, cur);
    let risk = BigInt(0), why = "";
    if (units && D(l.unitPrice).gt(0)) { const use = D(l.quantity).lt(units) ? l.quantity : units; risk = mulMinor(use, l.unitPrice, cur); why = `${units} units were still unused`; }
    if (balance && minor(balance, cur) > BigInt(0)) { const cover = minor(balance, cur) < billed ? minor(balance, cur) : billed; if (cover > risk) { risk = cover; why = `${show(minor(balance, cur), cur)} of prepaid balance was still unused`; } }
    if (risk > billed) risk = billed;
    if (risk <= BigInt(0)) continue;
    mk({ ruleId: "unexpected_fee", code: "overage-prepaid", lineId: l.id, title: `Overage billed while prepaid allowance remains: "${l.description}"`, explanation: `${show(billed, cur)} of overage is billed, but ${why}. The prepaid allowance should be used up before any overage is charged.`, expected: "Overage only after the prepaid allowance is used", actual: show(billed, cur), risk, evidence: [`Overage line "${l.description}": ${l.total}`, terms.prepaidBalance || terms.prepaidUnits ? `Prepaid left (from your terms): ${terms.prepaidBalance ?? terms.prepaidUnits}` : `Prepaid left (from the bill): ${(unitsMatch ?? moneyMatch)?.[0]}`], confidence: terms.prepaidBalance || terms.prepaidUnits ? "high" : "medium", confidenceReason: terms.prepaidBalance || terms.prepaidUnits ? "Uses the balance you entered." : "The balance was read from the wording on the bill.", uncertainty: "A bucket that expires, or applies to a different product, would explain it.", action: "Ask the vendor to apply the prepaid balance first and credit the overage it covers.", likely: !!(terms.prepaidBalance || terms.prepaidUnits) });
  }
  return out;
}
