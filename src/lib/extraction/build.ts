import { residualOf } from "../audit/reconcile-gate";
import { readPatientFigures } from "../audit/patient-math";
import { lineProofs } from "./line-provenance";
import { sealSpans } from "../audit/completeness";
import { cleanPayloads } from "../niche/validate";
import { cleanPayDetails } from "../ap/payee-drift";
import { normalizeVendor } from "../audit/normalize";
import { resolveVendor } from "../ap/vendor-links";
import type { AppState, Invoice, Vendor } from "../types";
import { newId } from "../ids";
import { cleanText } from "./sanitize";
import { buildOrigin } from "./origin";
import { MAX_NUMBER_CHARS, MAX_VENDOR_CHARS, type ExtractedInvoice, MAX_DESC_CHARS } from "./types";

/** Turns reviewed extraction output into a stored Invoice, matching or creating the vendor. */
export function buildInvoice(e: ExtractedInvoice, state: AppState, createdAt = Date.now(), fileName = ""): { invoice: Invoice; newVendor?: Vendor } {
  // The review form can hand back edited text, so sanitize here as well as in the parsers.
  const vendorName = cleanText(e.vendorName, MAX_VENDOR_CHARS);
  const number = cleanText(e.number, MAX_NUMBER_CHARS);
  let vendor = resolveVendor(vendorName, state.vendors);
  let newVendor: Vendor | undefined;
  if (!vendor) {
    vendor = newVendor = { id: `v-${createdAt.toString(36)}-${newId().slice(0, 6)}`, name: vendorName, category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true } };
  }
  const aliasNote = vendorName && normalizeVendor(vendorName) !== normalizeVendor(vendor.name) ? `The document names the vendor "${vendorName}"; it is filed under ${vendor.name}, which you linked it to.` : "";
  const id = `inv-up-${createdAt.toString(36)}-${newId().slice(0, 8)}`;
  const invoice: Invoice = {
    id, vendorId: vendor.id, vendorName: vendor.name, number, date: e.date, dueDate: e.dueDate, currency: e.currency,
    lineItems: e.lines.map((l, i) => ({ ...l, description: cleanText(l.description, MAX_DESC_CHARS), id: `${id}-l${i + 1}` })),
    subtotal: e.subtotal, discounts: e.discounts, fees: e.fees, taxAmount: e.taxAmount, taxRate: e.taxRate, total: e.total,
    paymentStatus: "unpaid", ...(e.isCredit ? { isCredit: true } : {}), source: "upload", ...(e.medical ? { medical: true } : {}), ...(e.confirmedFields?.length ? { uncertainFields: [...e.confirmedFields] } : {}), ...(e.lowConfidence?.length ? { unconfirmedFields: [...e.lowConfidence] } : {}), ...(e.payDetails && cleanPayDetails(e.payDetails) ? { payDetails: cleanPayDetails(e.payDetails)! } : {}), ...(e.notes?.length || aliasNote ? { readNotes: [...(aliasNote ? [aliasNote] : []), ...(e.notes ?? [])].slice(0, 10).map((n) => cleanText(n, 300)) } : {}), ...(cleanPayloads(e.payloads) ? { payloads: cleanPayloads(e.payloads)! } : {}), ...(e.paymentTerms?.trim() ? { paymentTerms: cleanText(e.paymentTerms, 200) } : {}), extraction: e.method === "mock-demo" ? "mock" : e.method, ...(e.method !== "mock-demo" && buildOrigin(e, fileName) ? { origin: buildOrigin(e, fileName)! } : {}), createdAt,
  };
  if (e.layoutPrint) invoice.layoutPrint = e.layoutPrint;
  if (e.priorBalance) invoice.priorBalance = e.priorBalance;
  if (e.priorPayments) invoice.priorPayments = e.priorPayments;
  if (e.carriedDue && !e.isCredit) invoice.carriedDue = e.carriedDue;
  if (e.method === "ocr" && e.ocrConfidence !== undefined) invoice.ocrConfidence = e.ocrConfidence;
  // Capped: each entry keeps a line of the bill's text.
  if (e.method !== "mock-demo") {
    invoice.lineProofs = sealSpans(lineProofs(e).slice(0, 500));
    invoice.proofVersion = 1;
  }
  const figures = invoice.medical && e.rawText ? readPatientFigures(e.rawText) : null;
  if (figures) invoice.patientFigures = figures;
  const residual = e.figuresConfirmed ? residualOf(invoice) : null;
  if (residual) invoice.figuresConfirmed = residual.stamp;
  return { invoice, newVendor };
}
