/**
 * CUSUM and Page-Hinkley on the price per unit of plain recurring lines. Lines with a medical code or a printed period belong to
 * the rate-drift check (audit/rate-drift.ts) and are skipped here, so one rise is never reported twice.
 */
import { priorInvoices } from "../../lib/audit/history";
import { formatMoney } from "../../lib/audit/money";
import { makeFinding } from "../../lib/audit/rules/util";
import { periodsOf, serviceKey } from "../../lib/audit/tactics/util";
import type { AuditContext } from "../../lib/audit/types";
import { isVerified } from "../../lib/audit/verified";
import { exact, fromMinor, toMinor } from "../../lib/engine/minor";
import { lineCode } from "../../lib/medical-tracking";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../../lib/types";
import { rateCreep, type RatePoint } from "./changepoint";

const MICRO = 1_000_000;

const plain = new WeakMap<Invoice, InvoiceLineItem[]>();
const plainLines = (inv: Invoice): InvoiceLineItem[] => plain.get(inv) ?? (plain.set(inv, pickPlain(inv)), plain.get(inv)!);
function pickPlain(inv: Invoice): InvoiceLineItem[] {
  const dated = new Set(periodsOf(inv).map((x) => x.l.id));
  return inv.lineItems.filter((l) => l.kind === "item" && !dated.has(l.id) && !(inv.medical && lineCode(l.description)));
}

/** Price per unit in millionths of a minor unit. */
function rateOf(inv: Invoice, l: InvoiceLineItem): number | null {
  const total = toMinor(l.total, inv.currency), [q, places] = exact(l.quantity);
  return total > BigInt(0) && q > BigInt(0) ? Number((total * BigInt(MICRO) * BigInt(10) ** BigInt(places)) / q) : null;
}

export function creepFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (inv.isCredit || ctx.vendor?.billing === "variable") return [];
  const prior = priorInvoices(inv, ctx).filter((p) => !p.isCredit && p.currency === inv.currency && isVerified(p));
  if (prior.length < 4) return [];
  const out: AuditFinding[] = [];
  for (const line of plainLines(inv)) {
    const key = serviceKey(line.description), now = rateOf(inv, line);
    if (!key || now === null) continue;
    const series: RatePoint[] = [];
    for (const p of prior) {
      const l = plainLines(p).find((x) => serviceKey(x.description) === key);
      const rateMicro = l ? rateOf(p, l) : null;
      if (rateMicro !== null) series.push({ date: p.date, rateMicro });
    }
    const creep = rateCreep([...series, { date: inv.date, rateMicro: now }]);
    if (!creep?.signals.length || !creep.everyStepSmall || !creep.steady || creep.riseBp <= 0) continue;
    const money = (micro: number) => formatMoney(fromMinor(BigInt(Math.round(micro / MICRO)), inv.currency), inv.currency);
    const pct = `${(creep.riseBp / 100).toFixed(1)}%`;
    out.push(makeFinding(inv, {
      ruleId: "price_history", key: `rate-creep-${line.id}`, classification: "REVIEW_NEEDED", severity: "low",
      title: `Slow price creep on "${line.description}": up ${pct} per unit`,
      explanation: `No single bill rose enough to stand out, but the price per unit has moved steadily from ${money(creep.baselineMicro)} to ${money(creep.latestMicro)} over ${creep.points} bills.`,
      expected: `${money(creep.baselineMicro)} per unit`, actual: `${money(creep.latestMicro)} per unit`, difference: `+${pct}`,
      evidence: [`Line "${line.description}": ${creep.points} bills compared`, `Detectors: ${creep.signals.map((s) => (s.detector === "cusum" ? "CUSUM" : "Page-Hinkley")).join(", ")}`],
      confidence: "medium", confidenceReason: "Computed from the unit price on each earlier bill from this vendor.",
      uncertainty: "An agreed yearly increase or a plan change can look like this.",
      recommendedAction: "Ask the vendor which change in your agreement explains the price.",
      amountAtRisk: "0.00",
    }));
  }
  return out;
}
