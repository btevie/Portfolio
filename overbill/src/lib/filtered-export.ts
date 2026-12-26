import { safeCsvRow } from "./csv-safe";
import { isSimulated } from "./evidence";
import { resolveProfile, type Destination } from "./export-profiles";
import { matcher, maskText, privateTerms } from "./redact";
import { amountRanges, totalRange } from "../quant/detect/ocrInterval";
import type { AppState, Invoice, RecoveryRecord, RecoveryStatus } from "./types";

export type DisputeFilter = "all" | "any" | "none" | RecoveryStatus;
export interface ExportFilter { vendorId?: string; from?: string; to?: string; dispute: DisputeFilter; includeMedical?: boolean; redact?: boolean; destination?: Destination }

const casesFor = (s: AppState, i: Invoice) => s.recovery.filter((r) => r.invoiceId === i.id);

/** The filter after the destination has capped it: a vendor copy is always masked and never holds medical bills. */
const capped = (f: ExportFilter): ExportFilter => { const p = resolveProfile(f.destination, f); return { ...f, redact: p.redact, includeMedical: p.includeMedical }; };

export function filterInvoices(s: AppState, f0: ExportFilter): { invoices: Invoice[]; cases: RecoveryRecord[] } {
  const f = capped(f0);
  const invoices = s.invoices.filter((i) => {
    if (isSimulated(i) || (i.medical && !f.includeMedical)) return false;
    if (f.vendorId && i.vendorId !== f.vendorId) return false;
    if ((f.from && !(i.date >= f.from)) || (f.to && !(i.date && i.date <= f.to))) return false;
    const c = casesFor(s, i);
    return f.dispute === "all" ? true : f.dispute === "any" ? c.length > 0 : f.dispute === "none" ? c.length === 0 : c.some((r) => r.status === f.dispute);
  });
  const ids = new Set(invoices.map((i) => i.id));
  return { invoices, cases: s.recovery.filter((r) => r.invoiceId && ids.has(r.invoiceId)) };
}

export function exportCsv(s: AppState, f0: ExportFilter): { text: string; count: number } {
  const f = capped(f0), { invoices } = filterInvoices(s, f);
  const res = matcher(privateTerms(s));
  const hide = (v: string) => (f.redact ? maskText(v, res) : v);
  // Extra columns only when some total on this export could be read two ways and nobody has confirmed it.
  const ranges = new Map(invoices.flatMap((i) => { const r = totalRange(i); return r ? [[i.id, r] as const] : []; }));
  const rows = [safeCsvRow(["vendor", "invoice_number", "invoice_date", "due_date", "currency", "total", "payment_status", "dispute_status", "category", "tags", ...(ranges.size ? ["total_low", "total_high"] : [])])];
  for (const i of invoices) rows.push(safeCsvRow([hide(i.vendorName), f.redact && i.number ? "********" : i.number, i.date, i.dueDate, i.currency, i.total, i.paymentStatus, casesFor(s, i).map((r) => r.status).join("; "), hide(s.ap?.coding?.[i.id]?.bucket ?? ""), hide((s.ap?.tags?.[i.id] ?? []).join("; ")), ...(ranges.size ? [ranges.get(i.id)?.low ?? "", ranges.get(i.id)?.high ?? ""] : [])]));
  return { text: rows.join("\n") + "\n", count: invoices.length };
}

/** A partial extract for sharing. It deliberately has no `version`, so it can never be restored over the full data by mistake. */
export function exportJson(s: AppState, f0: ExportFilter, now = new Date()): { text: string; count: number } {
  const f = capped(f0), { invoices, cases } = filterInvoices(s, f);
  const vendors = s.vendors.filter((v) => invoices.some((i) => i.vendorId === v.id));
  const res = matcher(privateTerms(s));
  const walk = (v: unknown, key = ""): unknown => {
    if (typeof v === "string") return /id$/i.test(key) || /^-?\d+(\.\d+)?$/.test(v) && key !== "number" ? v : key === "number" && v ? "********" : maskText(v, res);
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  // Figures that could be read two ways go out as ranges until the person confirms them.
  const ranges = invoices.flatMap((i) => amountRanges(i).map(({ field, low, high }) => ({ invoiceId: i.id, field, low, high })));
  const body = { invoices, vendors, recovery: cases };
  return { text: JSON.stringify({ kind: "overbill-filtered-export", exportedAt: now.toISOString(), redacted: !!f.redact, ...(f.redact ? (walk(body) as typeof body) : body), ...(ranges.length ? { amountRanges: ranges } : {}) }, null, 2), count: invoices.length };
}
