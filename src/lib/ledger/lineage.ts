/** Every record behind a finding, by id, with the line sums redone, plus the JSON evidence export built from them. */
import { priorInvoices, netOf, isDuplicateCopy } from "../audit/history";
import { D } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import { centCheck } from "../evidence-bundle";
import { findingBasis, uncertainFieldLabels } from "../evidence";
import type { Statement } from "../recon/reconcile";
import { redactForShare } from "../../security/share-redact";
import { canonical, sha256Hex } from "../state-ledger";
import type { AppState, AuditFinding, ISODate, Invoice } from "../types";
import { billPosition, exact as money } from "./position";
import { ratesOn } from "./rates";

type Src = Pick<AppState, "invoices" | "vendors" | "contractRates" | "credits" | "recovery" | "decisions">;

export function lineageFor(state: Src, inv: Invoice, f: AuditFinding) {
  const names = (id: string) => new RegExp(`(^|[^A-Za-z0-9])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9])`).test(f.id);
  const hit = inv.lineItems.filter((l) => names(l.id) || f.title.includes(`"${l.description}"`));
  const lines = hit.length ? hit : inv.lineItems;
  const sums = centCheck(inv).lines;
  const keys = lines.map((l) => normalizeDescription(l.description));
  const real = state.invoices.filter((i) => !i.isCredit && i.extraction !== "mock");
  const history = priorInvoices(inv, { invoices: real } as Parameters<typeof priorInvoices>[1]).slice(-6).map((p) => ({
    id: p.id, number: p.number, date: p.date, currency: p.currency, net: money(netOf(p)), total: p.total,
    matchingLines: p.lineItems.filter((l) => keys.includes(normalizeDescription(l.description))).map((l) => ({ id: l.id, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: l.total })),
  }));
  const rates = ratesOn(state.contractRates.filter((r) => r.vendorId === inv.vendorId && r.currency === inv.currency), inv.date)
    .filter((r) => keys.some((k) => k.includes(normalizeDescription(r.match))));
  const basis = findingBasis(f);
  const unsure = uncertainFieldLabels(inv);
  return {
    finding: { id: f.id, rule: f.ruleId, title: f.title, expected: f.expected, actual: f.actual, difference: f.difference, amountAtRisk: f.amountAtRisk, decision: state.decisions[f.id] ?? "open", evidence: f.evidence },
    invoice: { id: inv.id, vendorId: inv.vendorId, vendor: inv.vendorName, number: inv.number, date: inv.date, dueDate: inv.dueDate, currency: inv.currency, readBy: inv.extraction ?? "sample", sealSha256: inv.integrity?.payloadSha256 ?? null },
    lines: lines.map((l) => { const c = sums[inv.lineItems.indexOf(l)]; return { id: l.id, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, stated: c.stated, computed: c.computed, difference: c.difference, taxRate: l.taxRate ?? inv.taxRate ?? null }; }),
    tax: { currency: inv.currency, rate: inv.taxRate ?? null, amount: inv.taxAmount, rateTypedByUser: !!inv.taxRateByUser, fx: inv.fx ?? null },
    history,
    copies: real.filter((i) => i.id !== inv.id && isDuplicateCopy(i, inv)).map((i) => ({ id: i.id, number: i.number, date: i.date, total: i.total })),
    rules: { rates, vendorContract: state.vendors.find((v) => v.id === inv.vendorId)?.contract ?? null },
    certainty: {
      basis: basis.label,
      /** True when a figure came from reading a document, so it should be compared with the original before acting. */
      checkOriginal: inv.extraction === "ocr" || inv.extraction === "pdf" || inv.extraction === "text" || unsure.length > 0,
      unsureFields: unsure, readNotes: inv.readNotes ?? [], uncertainty: f.uncertainty,
    },
  };
}
export type Lineage = ReturnType<typeof lineageFor>;

/** Deterministic for the same data and day. The hash shows the file was not edited afterwards; it does not prove who made it. */
export function evidenceExport(state: Src, inv: Invoice, findings: AuditFinding[], today: ISODate, statements: Statement[] = [], hide = false): string {
  const body = { format: "overbill-evidence/1", generatedOn: today, findings: findings.map((f) => lineageFor(state, inv, f)), position: billPosition(state, inv, statements), amountsAreDecimalStrings: true, total: money(D(inv.total)) };
  // Masked value by value, before hashing, so a redacted file still verifies and its structure is untouched.
  const full = state as AppState;
  const plain = JSON.parse(JSON.stringify(body), hide ? (_k, v) => (typeof v === "string" ? redactForShare(v, full) : v) : undefined) as typeof body;
  return JSON.stringify({ ...plain, sha256: sha256Hex(canonical(plain)) }, null, 2);
}
