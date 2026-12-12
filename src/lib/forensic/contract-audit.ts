/**
 * Contract-rule vs invoice auditor. The person types the limits from the agreement (ceilings, volume bands, an escalation limit, a
 * per-bill maximum, the day notice was given); every check is integer arithmetic on minor units and nothing is guessed: a limit that
 * was not entered is never checked. Renewal date and notice days come from the vendor's existing contract card.
 */
import { daysBetween, DAY, normalizeDescription, parseISO } from "../audit/normalize";
import { toMinor } from "../engine/minor";
import type { ContractTerms, Invoice, InvoiceLineItem, ISODate, Vendor } from "../types";
import { fromMicro, lineMinor, micro, minorStr, oneUnit, pctOf, show } from "./money";

export type BreachKind = "rate_cap" | "tier_cap" | "escalation" | "invoice_cap" | "notice_missed" | "notice_late" | "billed_after_notice";
export interface Breach {
  id: string; invoiceId: string; vendorId: string; lineId?: string; kind: BreachKind; severity: "medium" | "high";
  currency: string;
  /** Integer minor units, as strings. `over` is what was billed beyond the contract (0 when the breach is a missed window, not a price). */
  expectedMinor: string; actualMinor: string; overMinor: string;
  title: string; detail: string;
  /** What the claim is measured against: a typed ceiling, a band, an earlier bill, or a date in the agreement. */
  baseline: { kind: "cap" | "band" | "prior_invoice" | "contract"; ref: string; text: string; date?: ISODate };
}

const live = (i: Invoice) => !i.isCredit && !i.voided && i.extraction !== "mock";
const within = (date: string, from?: string, to?: string) => (!from || date >= from) && (!to || date <= to);
const matches = (desc: string, match: string) => { const m = normalizeDescription(match); return m.length > 0 && normalizeDescription(desc).includes(m); };
const sev = (overMinor: bigint, currency: string): "medium" | "high" => (overMinor >= oneUnit(currency) * BigInt(100) ? "high" : "medium");
const addDays = (date: string, n: number): ISODate => new Date((parseISO(date) ?? 0) + n * DAY).toISOString().slice(0, 10);

/** Every breach of `terms` in one vendor's bills. Pure. `invoices` may hold other vendors' bills; only this vendor's are read. */
export function auditContract(vendor: Pick<Vendor, "id" | "name" | "contract">, terms: ContractTerms | undefined, invoices: Invoice[]): Breach[] {
  const mine = invoices.filter((i) => i.vendorId === vendor.id && live(i));
  const out: Breach[] = [];
  const cur = terms?.currency;

  for (const inv of mine) {
    if (terms && inv.currency === cur) {
      for (const line of inv.lineItems) {
        if (line.kind !== "item") continue;
        const unit = micro(line.unitPrice);
        // 1. Flat ceilings
        for (const cap of terms.caps ?? []) {
          if (!matches(line.description, cap.match) || !within(inv.date, cap.validFrom, cap.validTo)) continue;
          const max = micro(cap.maxUnitPrice);
          if (unit <= max) continue;
          const over = lineMinor(unit - max, line.quantity, inv.currency);
          if (over <= BigInt(0)) continue;
          out.push({ id: `ctr:${inv.id}:rate_cap:${line.id}:${cap.id}`, invoiceId: inv.id, vendorId: vendor.id, lineId: line.id, kind: "rate_cap", severity: sev(over, inv.currency), currency: inv.currency,
            expectedMinor: minorStr(lineMinor(max, line.quantity, inv.currency)), actualMinor: minorStr(toMinor(line.total, inv.currency)), overMinor: minorStr(over),
            title: `Above the agreed ceiling: "${line.description}"`, detail: `Billed ${fromMicro(unit)} per unit; the agreement caps it at ${fromMicro(max)}. ${line.quantity} units over by ${fromMicro(unit - max)} each = ${show(over, inv.currency)}.`,
            baseline: { kind: "cap", ref: cap.id, text: `Ceiling ${cap.maxUnitPrice} per ${cap.unit ?? "unit"} for "${cap.match}"${cap.note ? ` (${cap.note})` : ""}` } });
        }
        // 2. Volume bands: the band with the largest fromQty not above this quantity applies
        const qty = micro(line.quantity);
        const band = (terms.bands ?? []).filter((b) => matches(line.description, b.match) && micro(b.fromQty) <= qty).sort((a, b) => (micro(b.fromQty) > micro(a.fromQty) ? 1 : -1))[0];
        if (band) {
          const max = micro(band.maxUnitPrice);
          if (unit > max) {
            const over = lineMinor(unit - max, line.quantity, inv.currency);
            if (over > BigInt(0)) out.push({ id: `ctr:${inv.id}:tier_cap:${line.id}:${band.id}`, invoiceId: inv.id, vendorId: vendor.id, lineId: line.id, kind: "tier_cap", severity: sev(over, inv.currency), currency: inv.currency,
              expectedMinor: minorStr(lineMinor(max, line.quantity, inv.currency)), actualMinor: minorStr(toMinor(line.total, inv.currency)), overMinor: minorStr(over),
              title: `Volume-band price not applied: "${line.description}"`, detail: `${line.quantity} units reach the band from ${band.fromQty}, where the price may not exceed ${band.maxUnitPrice}. Billed ${fromMicro(unit)}; over by ${show(over, inv.currency)}.`,
              baseline: { kind: "band", ref: band.id, text: `From ${band.fromQty} units: at most ${band.maxUnitPrice} each, for "${band.match}"` } });
          }
        }
        // 3. Escalation: against the same item's price at least `afterDays` earlier
        if (terms.escalation) {
          const gap = terms.escalation.afterDays ?? 365, d = parseISO(inv.date);
          const key = normalizeDescription(line.description);
          let prior: { inv: Invoice; line: InvoiceLineItem } | undefined;
          for (const o of mine) {
            const od = parseISO(o.date);
            if (o.id === inv.id || o.currency !== inv.currency || d === null || od === null || daysBetween(od, d) < gap) continue;
            const l = o.lineItems.find((x) => x.kind === "item" && normalizeDescription(x.description) === key);
            if (l && (!prior || o.date > prior.inv.date)) prior = { inv: o, line: l };
          }
          if (prior) {
            const base = micro(prior.line.unitPrice), allowed = base + pctOf(base, terms.escalation.maxPct);
            if (unit > allowed) {
              const over = lineMinor(unit - allowed, line.quantity, inv.currency);
              if (over > BigInt(0)) out.push({ id: `ctr:${inv.id}:escalation:${line.id}`, invoiceId: inv.id, vendorId: vendor.id, lineId: line.id, kind: "escalation", severity: sev(over, inv.currency), currency: inv.currency,
                expectedMinor: minorStr(lineMinor(allowed, line.quantity, inv.currency)), actualMinor: minorStr(toMinor(line.total, inv.currency)), overMinor: minorStr(over),
                title: `Price rise beyond the escalation limit: "${line.description}"`, detail: `${fromMicro(base)} on ${prior.inv.date} (bill ${prior.inv.number}) plus the allowed ${terms.escalation.maxPct}% is ${fromMicro(allowed)}; billed ${fromMicro(unit)}. Over by ${show(over, inv.currency)} across ${line.quantity} units.`,
                baseline: { kind: "prior_invoice", ref: prior.inv.id, date: prior.inv.date, text: `Bill ${prior.inv.number} dated ${prior.inv.date}: ${fromMicro(base)} per unit; limit ${terms.escalation.maxPct}% a ${gap >= 360 ? "year" : `${gap} days`}` } });
            }
          }
        }
      }
      // 4. Per-bill maximum
      if (terms.maxInvoiceTotal) {
        const max = toMinor(terms.maxInvoiceTotal, inv.currency), total = toMinor(inv.total, inv.currency);
        if (total > max) out.push({ id: `ctr:${inv.id}:invoice_cap`, invoiceId: inv.id, vendorId: vendor.id, kind: "invoice_cap", severity: sev(total - max, inv.currency), currency: inv.currency,
          expectedMinor: minorStr(max), actualMinor: minorStr(total), overMinor: minorStr(total - max),
          title: "Bill total above the agreed maximum", detail: `The agreement allows at most ${show(max, inv.currency)} per bill; this one is ${show(total, inv.currency)}.`,
          baseline: { kind: "contract", ref: "maxInvoiceTotal", text: `Maximum per bill ${terms.maxInvoiceTotal} ${inv.currency}` } });
      }
    }
  }

  // 5. Notice window, from the vendor's renewal date and notice days
  const c = vendor.contract;
  if (c?.renewalDate && c.noticeDays !== undefined && parseISO(c.renewalDate) !== null) {
    const deadline = addDays(c.renewalDate, -c.noticeDays), given = terms?.noticeGivenOn;
    const base = { kind: "contract" as const, ref: "renewal", date: c.renewalDate, text: `Renews ${c.renewalDate}; ${c.noticeDays} days' notice, so notice was due by ${deadline}${given ? `; given ${given}` : "; none recorded"}` };
    const after = mine.filter((i) => i.date >= c.renewalDate!).sort((a, b) => a.date.localeCompare(b.date));
    // A renewal date that was never updated sits far behind the bills. When several bills follow it, only a first bill inside the notice horizon
    // (renewal date + notice days) is the bill of a new term; otherwise the date is stale and no old bill is claimed.
    const first = after.length > 1 && daysBetween(parseISO(c.renewalDate)!, parseISO(after[0].date)!) > c.noticeDays ? undefined : after[0];
    if (first) {
      const total = toMinor(first.total, first.currency);
      if (given && given <= deadline) out.push({ id: `ctr:${first.id}:billed_after_notice`, invoiceId: first.id, vendorId: vendor.id, kind: "billed_after_notice", severity: "high", currency: first.currency,
        expectedMinor: "0", actualMinor: minorStr(total), overMinor: minorStr(total),
        title: "Billed for a new term after valid notice", detail: `Notice was given ${given}, ${daysBetween(parseISO(given)!, parseISO(deadline)!)} days before the deadline of ${deadline}. This bill is dated ${first.date}, after the ${c.renewalDate} renewal. It is a claim unless it is a final settlement bill.`, baseline: base });
      else if (given && given > deadline) out.push({ id: `ctr:${first.id}:notice_late`, invoiceId: first.id, vendorId: vendor.id, kind: "notice_late", severity: "medium", currency: first.currency,
        expectedMinor: "0", actualMinor: minorStr(total), overMinor: "0",
        title: "Notice was given after the deadline", detail: `Notice on ${given} is ${daysBetween(parseISO(deadline)!, parseISO(given)!)} days after the deadline of ${deadline}, so the new term probably binds. Check the agreement for a goodwill or early-exit clause.`, baseline: base });
      else if (!given) out.push({ id: `ctr:${first.id}:notice_missed`, invoiceId: first.id, vendorId: vendor.id, kind: "notice_missed", severity: "medium", currency: first.currency,
        expectedMinor: "0", actualMinor: minorStr(total), overMinor: "0",
        title: "Renewed with no notice on record", detail: `The agreement renewed on ${c.renewalDate} and notice was due by ${deadline}. No notice is recorded, so this bill is probably owed. Record the date notice was given if it was.`, baseline: base });
    }
  }
  return out.sort((a, b) => (BigInt(b.overMinor) > BigInt(a.overMinor) ? 1 : BigInt(b.overMinor) < BigInt(a.overMinor) ? -1 : a.id.localeCompare(b.id)));
}

/** Every breach across all vendors that have terms or a renewal on record. */
export function auditAllContracts(vendors: Vendor[], terms: Record<string, ContractTerms> | undefined, invoices: Invoice[]): Breach[] {
  return vendors.filter((v) => terms?.[v.id] || (v.contract?.renewalDate && v.contract.noticeDays !== undefined)).flatMap((v) => auditContract(v, terms?.[v.id], invoices));
}
