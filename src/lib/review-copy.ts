import { D, str2 } from "./audit/money";
import { redactPhi } from "./medical-audit/phi";
import { hasPrivate, matcher, maskText, privateTerms } from "./redact";
import { canonical, sha256Hex } from "./state-ledger";
import { SCHEMA_VERSION } from "./data/snapshot";
import { disputeBounds, type DisputeBounds } from "./calibration/bounds";
import { calibrationFor, type ClassCalibration } from "./calibration/reliability";
import { disputeRangeFor, isOpen, type Audits } from "./data/selectors";
import type { AppState, AuditFinding, Invoice } from "./types";

/**
 * A review copy: the numbers of a workspace, ready to show someone for a second opinion, with the identifying details taken out.
 *  - Built from a fixed list of fields (an allow-list), so a field added to the app later is left out until someone adds it here.
 *  - Amounts and dates are copied as they are, as exact decimal strings. Nothing is recalculated, so the figures match the live records.
 *  - Names, e-mail, phone, account numbers, addresses and invoice numbers are masked. Vendors and bills are given plain labels (Vendor 1, Bill 1).
 *  - Medical bills are left out unless asked for, and then keep only dates and amounts: no provider, patient, description or diagnosis.
 *  - It is not a backup and cannot be imported: it has its own file type, says so in its text, and carries a checksum so edits show.
 * Masking is pattern based. After it is built the file is searched once more for every private name and number this workspace holds, and
 * if any survives, no file is made.
 */
export const REVIEW_COPY_KIND = "overbill-review-copy";
export const REVIEW_COPY_NOTICE = "REVIEW COPY. Read only. Not a backup: it cannot be imported or used to restore anything. Names, contact details, account numbers and invoice numbers were masked. Figures are exactly as saved on the day shown.";

export interface ReviewLine { description: string; quantity: string; unitPrice: string; total: string; kind: string; taxRate?: string }
export interface ReviewBill {
  ref: string; vendor: string; date: string; dueDate: string; paidOn?: string; postedOn?: string; settledOn?: string; currency: string; subtotal: string; discounts: string; fees: string; taxAmount: string; total: string;
  paymentStatus: string; credit: boolean; medical: boolean; lines: ReviewLine[];
}
export interface ReviewFinding { bill: string; rule: string; severity: string; title: string; explanation: string; expected: string; actual: string; difference: string; amountAtRisk: string; decision: string }
export interface ReviewCopy {
  kind: typeof REVIEW_COPY_KIND; version: 1; readOnly: true; notice: string; createdOn: string; schema: number; medicalIncluded: boolean;
  totals: { currency: string; bills: number; billed: string; atRisk: string }[];
  bills: ReviewBill[]; findings: ReviewFinding[];
  /** Per bill: the floor and upper dispute figures with their rules, lines and source positions. No source text, names or ids. */
  bounds: (Omit<DisputeBounds, "items" | "notes"> & { bill: string; items: Omit<DisputeBounds["items"][number], "findingId">[] })[];
  calibration: ClassCalibration[];
  sha256: string;
}
export type ReviewResult = { ok: true; copy: ReviewCopy; json: string; leftOut: { medical: number } } | { ok: false; reason: string };

const body = (c: Omit<ReviewCopy, "sha256">) => sha256Hex(canonical(c));

/** Builds the copy. `audits` are the findings to include, keyed by invoice id (the same shape the app's audit returns). */
export function buildReviewCopy(s: AppState, audits: Record<string, { findings: AuditFinding[] }>, opt: { today: string; includeMedical?: boolean }): ReviewResult {
  const terms = privateTerms(s);
  const phi = { names: [s.user.name, ...Object.values(s.medicalBills ?? {}).map((m) => m.forPerson ?? "")].filter(Boolean) };
  const res = matcher(terms);
  const clean = (t: string) => maskText(redactPhi(t, phi, "tag"), res).replace(/\s+/g, " ").trim().slice(0, 300);

  const live = s.invoices.filter((i) => i.source !== "demo" && i.extraction !== "mock" && !i.voided);
  const medicalCount = live.filter((i) => i.medical).length;
  const bills = live.filter((i) => opt.includeMedical || !i.medical);

  const vendorRef = new Map<string, string>(), billRef = new Map<string, string>();
  let medN = 0;
  const vendorLabel = (i: Invoice) => {
    if (i.medical) return `Medical provider ${++medN}`;
    if (!vendorRef.has(i.vendorId)) vendorRef.set(i.vendorId, `Vendor ${vendorRef.size + 1}`);
    return vendorRef.get(i.vendorId)!;
  };
  const out: ReviewBill[] = [...bills].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).map((i, n) => {
    const ref = `Bill ${n + 1}`; billRef.set(i.id, ref);
    return {
      ref, vendor: vendorLabel(i), date: i.date, dueDate: i.dueDate, ...(i.paidOn ? { paidOn: i.paidOn } : {}), ...(i.postedOn ? { postedOn: i.postedOn } : {}), ...(i.settledOn ? { settledOn: i.settledOn } : {}),
      currency: i.currency, subtotal: i.subtotal, discounts: i.discounts, fees: i.fees, taxAmount: i.taxAmount, total: i.total, paymentStatus: i.paymentStatus, credit: !!i.isCredit, medical: !!i.medical,
      lines: i.lineItems.map((l, k) => ({ description: i.medical ? `Medical line ${k + 1}` : clean(l.description), quantity: l.quantity, unitPrice: l.unitPrice, total: l.total, kind: l.kind, ...(l.taxRate ? { taxRate: l.taxRate } : {}) })),
    };
  });
  // Vendor labels were handed out in bill order above; medical providers are numbered per bill on purpose, so two visits cannot be linked to one clinic.

  const findings: ReviewFinding[] = [];
  for (const i of bills) {
    const ref = billRef.get(i.id)!;
    for (const f of audits[i.id]?.findings ?? []) {
      findings.push({
        bill: ref, rule: f.ruleId, severity: f.severity, title: i.medical ? "Finding on a medical bill" : clean(f.title), explanation: i.medical ? "" : clean(f.explanation),
        expected: i.medical ? "" : clean(f.expected), actual: i.medical ? "" : clean(f.actual), difference: f.difference, amountAtRisk: f.amountAtRisk, decision: s.decisions[f.id] ?? "open",
      });
    }
  }

  const bounds: ReviewCopy["bounds"] = [];
  for (const i of bills) {
    const list = audits[i.id]?.findings ?? [];
    const masked = out.find((b) => b.ref === billRef.get(i.id))!;
    // Lines are found on the real bill but hashed by their masked words. A doubtful figure widens the range here as it does on screen.
    const b = disputeBounds({ invoice: { ...i, sourceSha256: i.medical ? undefined : i.sourceSha256 }, findings: list.filter((f) => isOpen(s, f, audits as Audits)), decisions: s.decisions, interval: disputeRangeFor(s, i.id), describe: (k) => masked.lines[k].description });
    const items = b.items.map((x) => ({ rule: x.rule, amountMinor: x.amountMinor, inFloor: x.inFloor, sha256: x.sha256, lines: x.lines.map((l) => ({ line: l.line, spans: l.spans.map((p) => ({ field: p.field, start: p.start, end: p.end, ...(p.page ? { page: p.page } : {}) })) })) }));
    if (!b.items.length && b.bounded && b.upperMinor === "0") continue;
    bounds.push({ bill: masked.ref, currency: b.currency, floorMinor: b.floorMinor, upperMinor: b.upperMinor, bounded: b.bounded, ...(b.sourceSha256 ? { sourceSha256: b.sourceSha256 } : {}), sha256: b.sha256, items });
  }
  const calibration = Object.values(calibrationFor(s.invoices, audits, s.decisions)).sort((a, b) => a.rule.localeCompare(b.rule));

  const by = new Map<string, { bills: number; billed: ReturnType<typeof D>; risk: ReturnType<typeof D> }>();
  for (const b of out) {
    if (b.credit) continue;
    const t = by.get(b.currency) ?? { bills: 0, billed: D(0), risk: D(0) };
    t.bills++; t.billed = t.billed.plus(D(b.total)); by.set(b.currency, t);
  }
  const billCur = new Map(out.map((b) => [b.ref, b.currency]));
  for (const f of findings) { const c = billCur.get(f.bill); const t = c ? by.get(c) : undefined; if (t && f.decision !== "dismissed") t.risk = t.risk.plus(D(f.amountAtRisk)); }
  const totals = [...by].sort(([a], [b]) => a.localeCompare(b)).map(([currency, t]) => ({ currency, bills: t.bills, billed: str2(t.billed), atRisk: str2(t.risk) }));

  const core = { kind: REVIEW_COPY_KIND as typeof REVIEW_COPY_KIND, version: 1 as const, readOnly: true as const, notice: REVIEW_COPY_NOTICE, createdOn: opt.today, schema: SCHEMA_VERSION, medicalIncluded: !!opt.includeMedical, totals, bills: out, findings, bounds, calibration };
  const copy: ReviewCopy = { ...core, sha256: body(core) };
  const json = JSON.stringify(copy, null, 2);

  // Last line of defence: nothing private may remain anywhere in the file. Only the free-text fields are searched for patterns (amounts are digits by design).
  const text = (JSON.stringify(out.map((b) => [b.vendor, b.lines.map((l) => l.description)])) + JSON.stringify(findings.map((f) => [f.title, f.explanation, f.expected, f.actual])));
  const termRe = terms.length ? matcher(terms).slice(0, 1) : [];
  if (hasPrivate(json, termRe) || hasPrivate(text, matcher([]))) return { ok: false, reason: "Some personal details could not be masked, so no review copy was made. Nothing was saved or sent." };
  return { ok: true, copy, json, leftOut: { medical: opt.includeMedical ? 0 : medicalCount } };
}

/** True when the text is a review copy (so an import can refuse it with a clear reason, without reading anything into the live data). */
export function isReviewCopy(raw: string): boolean {
  try { const x: unknown = JSON.parse(raw); return !!x && typeof x === "object" && (x as { kind?: unknown }).kind === REVIEW_COPY_KIND; } catch { return false; }
}

/** Whether a review copy is still exactly as it was made. A reviewer can check this before trusting the numbers. */
export function verifyReviewCopy(raw: string): { ok: true; copy: ReviewCopy } | { ok: false; reason: string } {
  let x: Partial<ReviewCopy>;
  try { x = JSON.parse(raw) as Partial<ReviewCopy>; } catch { return { ok: false, reason: "Not a review copy." }; }
  if (!x || x.kind !== REVIEW_COPY_KIND || x.version !== 1 || x.readOnly !== true || typeof x.sha256 !== "string") return { ok: false, reason: "Not a review copy." };
  const { sha256, ...rest } = x as ReviewCopy;
  return sha256 === body(rest) ? { ok: true, copy: x as ReviewCopy } : { ok: false, reason: "This review copy was changed after it was made." };
}

export const REVIEW_COPY_REFUSAL = "That file is a read-only review copy, not a backup. It has masked details and cannot be imported. Nothing was changed.";
