import { D } from "../money";
import type { Audits } from "../../data/selectors";
import { isOpen } from "../../data/selectors";
import type { AppState, Invoice } from "../../types";
import { auditMedicalInvoice, auditTelecomInvoice, auditUtilityInvoice, domainsOf } from "./adapters";
import { disputeClock, regimeById, type DisputeClock } from "./clocks";
import { matchKey } from "./key";
import { retroactiveLookback, type LookbackResult, type LookbackRule } from "./lookback";
import { DEFAULT_PREFS, telecomContext, type DomainPrefs } from "./prefs";
import type { DomainFinding } from "./types";
import { toCents } from "./types";

/** Every domain engine that applies to this bill. */
export function domainAudit(state: AppState, inv: Invoice, prefs: DomainPrefs = DEFAULT_PREFS): DomainFinding[] {
  if (inv.isCredit) return [];
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  const out: DomainFinding[] = [];
  for (const d of domainsOf(inv, vendor)) {
    if (d === "utility") out.push(...auditUtilityInvoice(inv, state.invoices, vendor));
    else if (d === "telecom") out.push(...auditTelecomInvoice(inv, telecomContext(prefs.telecom[inv.vendorId])));
    else if (d === "medical") out.push(...auditMedicalInvoice(inv, state.medicalBills?.[inv.id]));
  }
  return out;
}

/**
 * Recurring overcharges worth scanning history for: an agreed contract rate, a fee that an open "unexpected fee" finding points at,
 * and a telecom line the domain engine says should not be there. A rule is kept only when it explains two or more bills.
 */
export function lookbackRules(state: AppState, audits: Audits, domain: Record<string, DomainFinding[]>): LookbackRule[] {
  const rules = new Map<string, LookbackRule>();
  const add = (r: Omit<LookbackRule, "id">) => { if (r.match.length >= 4) { const id = `${r.vendorId}|${r.kind}|${r.match}|${r.validFrom ?? ""}|${r.validTo ?? ""}`; if (!rules.has(id)) rules.set(id, { ...r, id }); } };
  for (const c of state.contractRates) {
    const v = state.vendors.find((x) => x.id === c.vendorId);
    add({ vendorId: c.vendorId, vendorName: v?.name ?? "", label: `${c.match} above ${c.unitPrice} per ${c.unit}`, match: matchKey(c.match), kind: "rate", correctUnitPrice: c.unitPrice, currency: c.currency, source: "contract", validFrom: c.validFrom, validTo: c.validTo });
  }
  const byId = new Map(state.invoices.map((i) => [i.id, i]));
  for (const a of Object.values(audits)) {
    for (const f of a.findings) {
      if (f.ruleId !== "unexpected_fee" || !isOpen(state, f, audits)) continue;
      const inv = byId.get(f.invoiceId);
      const line = inv?.lineItems.find((l) => f.id.endsWith(`-${l.id}`) && D(l.total).gt(0));
      if (inv && line) add({ vendorId: inv.vendorId, vendorName: inv.vendorName, label: line.description, match: matchKey(line.description), kind: "fee", currency: inv.currency, source: "fee" });
    }
  }
  for (const [invId, list] of Object.entries(domain)) {
    const inv = byId.get(invId);
    if (!inv) continue;
    for (const f of list) if (f.domain === "telecom" && f.recurrenceKey && f.atRiskCents > 0) add({ vendorId: inv.vendorId, vendorName: inv.vendorName, label: f.title, match: f.recurrenceKey, kind: "fee", currency: inv.currency, source: "domain" });
  }
  return [...rules.values()];
}

export interface ClockRow { invoiceId: string; vendorName: string; number: string; date: string; currency: string; atRiskCents: number; short: DisputeClock | null; long: DisputeClock | null }
export interface Forensics { byInvoice: Record<string, DomainFinding[]>; lookbacks: LookbackResult[]; clocks: ClockRow[]; domainRiskCents: number }

/** Bills-first forensics for the whole workspace: domain findings, retroactive lookbacks and dispute clocks. Pure and deterministic. */
export function billForensics(state: AppState, audits: Audits, today: string, prefs: DomainPrefs = DEFAULT_PREFS): Forensics {
  const byInvoice: Record<string, DomainFinding[]> = {};
  for (const inv of state.invoices) { const f = domainAudit(state, inv, prefs); if (f.length) byInvoice[inv.id] = f; }
  const short = regimeById(prefs.shortWindow), long = regimeById(prefs.longWindow);
  const lookbacks = lookbackRules(state, audits, byInvoice)
    .map((r) => retroactiveLookback(state.invoices, r, [short, long], today))
    .filter((r) => r.rows.length >= 2)
    .sort((a, b) => b.totalCents - a.totalCents);
  const clocks: ClockRow[] = [];
  for (const inv of state.invoices) {
    if (inv.isCredit) continue;
    const open = (audits[inv.id]?.findings ?? []).filter((f) => isOpen(state, f, audits)).reduce((a, f) => a.plus(D(f.amountAtRisk)), D(0));
    const atRiskCents = Math.max(toCents(open), (byInvoice[inv.id] ?? []).reduce((a, f) => a + f.atRiskCents, 0));
    if (atRiskCents <= 0) continue;
    clocks.push({ invoiceId: inv.id, vendorName: inv.vendorName, number: inv.number, date: inv.date, currency: inv.currency, atRiskCents, short: disputeClock(inv.date, short, today), long: disputeClock(inv.date, long, today) });
  }
  const rank = (c: ClockRow) => (c.short && c.short.status !== "expired" ? c.short.daysLeft : c.long && c.long.status !== "expired" ? 1000 + c.long.daysLeft : 1e6);
  clocks.sort((a, b) => rank(a) - rank(b) || b.atRiskCents - a.atRiskCents);
  return { byInvoice, lookbacks, clocks, domainRiskCents: Object.values(byInvoice).flat().reduce((a, f) => a + f.atRiskCents, 0) };
}
