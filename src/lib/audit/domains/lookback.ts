import { D, Decimal } from "../money";
import { matchKey } from "./key";
import { lineTaxFactor, withTax } from "../rules/util";
import type { Invoice } from "../../types";
import { disputeClock, type DisputeClock, type DisputeRegime } from "./clocks";
import { toCents } from "./types";

/** A recurring overcharge to look for in every earlier bill from one vendor. */
export interface LookbackRule {
  id: string;
  vendorId: string;
  vendorName: string;
  label: string;
  /** Normalised text a line description must contain. */
  match: string;
  /** "rate": the unit price should be `correctUnitPrice`. "fee": the whole line should not be there. */
  kind: "rate" | "fee";
  correctUnitPrice?: string;
  currency: string;
  source: "contract" | "fee" | "domain";
  /** Days the agreed rate was in force; bills outside them are not compared. */
  validFrom?: string;
  validTo?: string;
}

export interface LookbackRow { invoiceId: string; number: string; date: string; overchargeCents: number; lineIds: string[]; clocks: DisputeClock[] }
export interface WindowTotal { regime: string; label: string; openCents: number; expiredCents: number; nextDeadline?: string; nextDaysLeft?: number }
export interface LookbackResult { rule: LookbackRule; rows: LookbackRow[]; totalCents: number; windows: WindowTotal[] }

/** Tax-inclusive overcharge on one invoice for one rule, in cents. */
function overcharge(inv: Invoice, rule: LookbackRule): { cents: number; lineIds: string[] } {
  let sum = D(0);
  const lineIds: string[] = [];
  if ((rule.validFrom && inv.date < rule.validFrom) || (rule.validTo && inv.date > rule.validTo)) return { cents: 0, lineIds };
  for (const l of inv.lineItems) {
    if (!rule.match || !matchKey(l.description).includes(rule.match)) continue;
    const net: Decimal = rule.kind === "fee" ? D(l.total) : D(l.unitPrice).minus(D(rule.correctUnitPrice)).times(D(l.quantity));
    if (net.lte("0.004")) continue;
    sum = sum.plus(D(withTax(net, lineTaxFactor(inv, l.taxRate))));
    lineIds.push(l.id);
  }
  return { cents: toCents(sum), lineIds };
}

/**
 * Scans every bill from the rule's vendor (same currency, credit notes left out) and adds up what the same mistake cost over time.
 * Each bill gets a dispute clock per regime, so the total splits into what can still be claimed and what the window has closed on.
 */
export function retroactiveLookback(invoices: Invoice[], rule: LookbackRule, regimes: DisputeRegime[], today: string): LookbackResult {
  const rows: LookbackRow[] = [];
  for (const inv of invoices) {
    if (inv.vendorId !== rule.vendorId || inv.isCredit || inv.currency !== rule.currency) continue;
    const o = overcharge(inv, rule);
    if (o.cents <= 0) continue;
    rows.push({ invoiceId: inv.id, number: inv.number, date: inv.date, overchargeCents: o.cents, lineIds: o.lineIds, clocks: regimes.map((r) => disputeClock(inv.date, r, today)).filter((c): c is DisputeClock => c !== null) });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.invoiceId.localeCompare(b.invoiceId));
  const windows = regimes.map((r): WindowTotal => {
    const cl = rows.map((x) => ({ x, c: x.clocks.find((c) => c.regime === r.id) })).filter((y): y is { x: LookbackRow; c: DisputeClock } => !!y.c);
    const open = cl.filter((y) => y.c.status !== "expired");
    const next = open.map((y) => y.c).sort((a, b) => a.daysLeft - b.daysLeft)[0];
    return { regime: r.id, label: r.label, openCents: open.reduce((a, y) => a + y.x.overchargeCents, 0), expiredCents: cl.filter((y) => y.c.status === "expired").reduce((a, y) => a + y.x.overchargeCents, 0), nextDeadline: next?.deadline, nextDaysLeft: next?.daysLeft };
  });
  return { rule, rows, totalCents: rows.reduce((a, r) => a + r.overchargeCents, 0), windows };
}
