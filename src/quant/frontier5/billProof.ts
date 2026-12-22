/** A saved bill against its vendor's declared price rules. Kept apart from the other adapters because the store loads it when a case opens. */
import { feeRuleFor } from "@/lib/audit/clauses";
import { normalizeDescription } from "@/lib/audit/normalize";
import { toCents } from "@/lib/quant/extreme/core";
import type { Invoice, InvoiceLineItem, Tariff, Vendor } from "@/lib/types";
import { buildProof, type FeeSpec, type TariffProof, type UsageRule } from "./tariffProof";

/** A decimal string as integer millionths, without going through a float. */
export function toMicro(v: string): number | null {
  const m = /^(\d{1,9})(?:\.(\d{0,6}))?$/.exec(v.trim());
  return m ? Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0")) : null;
}

function usageRule(t: Tariff, id: string, quantityMicro: number, bandBps: number, date: string): UsageRule | null {
  const promo = t.promoPrice && t.promoEnds && date <= t.promoEnds;
  const tiers = (promo ? [{ price: t.promoPrice!, upTo: undefined }] : t.tiers).map((x) => ({ rateMicro: toMicro(x.price), upToMicro: x.upTo === undefined ? undefined : toMicro(x.upTo) }));
  const includedMicro = toMicro(t.included || "0");
  if (includedMicro === null || tiers.some((x) => x.rateMicro === null || x.upToMicro === null)) return null;
  return { id, bandBps, includedMicro, tiers: tiers.map((x) => ({ rateMicro: x.rateMicro!, ...(x.upToMicro === undefined ? {} : { upToMicro: x.upToMicro! }) })), quantity: { minMicro: quantityMicro, maxMicro: quantityMicro, stepMicro: 0 } };
}

const bpsOf = (l: InvoiceLineItem) => (l.taxRate !== undefined && /^\d{1,2}(\.\d{1,2})?$/.test(l.taxRate) ? toCents(l.taxRate) : null);

/**
 * The proof for one bill, or null when no declared tariff names any of its lines. The whole total is tested only when every line is
 * named by a rule and carries a tax rate, and prices are tax-exclusive; otherwise just the tariff lines, before tax.
 */
export function proofFor(inv: Invoice, vendor: Vendor | undefined): TariffProof | null {
  const tariffs = vendor?.contract?.tariffs?.filter((t) => t.currency === inv.currency) ?? [];
  if (!tariffs.length || inv.isCredit) return null;
  const matched = new Map<Tariff, InvoiceLineItem[]>(), others: InvoiceLineItem[] = [];
  for (const l of inv.lineItems) {
    const t = tariffs.find((x) => normalizeDescription(l.description).includes(normalizeDescription(x.match)));
    if (t) matched.set(t, [...(matched.get(t) ?? []), l]); else others.push(l);
  }
  if (!matched.size) return null;

  const fees = others.map((l) => ({ l, rule: l.kind === "fee" ? feeRuleFor(vendor?.contract?.feeRules, l.description, inv.currency, inv.date) : undefined }));
  const lineCents = inv.lineItems.reduce((n, l) => n + toCents(l.total), 0);
  const taxInclusive = toCents(inv.taxAmount) > 0 && lineCents - toCents(inv.discounts) === toCents(inv.total);
  const whole = !taxInclusive && toCents(inv.discounts) === 0 && inv.lineItems.every((l) => bpsOf(l) !== null && toCents(l.total) >= 0)
    && fees.every((f) => f.rule && (!f.rule.allowed || f.rule.maxAmount !== undefined));
  if (taxInclusive) return null; // the declared prices are before tax, so there is nothing comparable

  const usage: UsageRule[] = [];
  let n = 0, billed = 0;
  for (const [t, lines] of matched) {
    // Quantities on one tariff are added up first, so included units and tiers apply once. Different tax rates stay apart only for the whole-bill test.
    const groups = new Map<number, InvoiceLineItem[]>();
    for (const l of lines) { const band = whole ? bpsOf(l)! : 0; groups.set(band, [...(groups.get(band) ?? []), l]); }
    if (groups.size > 1) return null; // one tariff at two tax rates: the tiers cannot be shared out honestly
    for (const [band, group] of groups) {
      const quantities = group.map((l) => toMicro(l.quantity));
      if (quantities.some((q) => q === null)) return null;
      const rule = usageRule(t, `${++n}:${t.match}`, quantities.reduce<number>((a, q) => a + q!, 0), band, inv.date);
      if (!rule) return null;
      usage.push(rule);
      billed += group.reduce((a, l) => a + toCents(l.total), 0);
    }
  }
  // A printed fee is pinned to what its rule allows: itself, the rule's cap, or nothing when the fee is not allowed at all.
  const specs: FeeSpec[] = whole ? fees.map(({ l, rule }, i) => { const c = !rule!.allowed ? 0 : Math.min(toCents(l.total), toCents(rule!.maxAmount)); return { id: `fee ${i + 1}: ${l.description.slice(0, 60)}`, bandBps: bpsOf(l)!, ranges: [[c, c]] }; }) : [];
  // Vendors may round each line rather than the whole bill, so a cent per line is not called unreachable.
  return whole
    ? buildProof("bill", toCents(inv.total), { usage, fees: specs }, inv.lineItems.length)
    : buildProof("tariff-lines", billed, { usage, fees: [] }, usage.length);
}
