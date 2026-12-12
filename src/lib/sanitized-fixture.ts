/**
 * Sanitized fixture export: a copy of the books that is safe to put in a bug report or a regression test. It is built from a whitelist, not
 * by masking a copy: only amounts, dates, currencies, statuses and structure are carried over; every name, number, address, free text
 * and medical detail is replaced with a stable alias. The relations a rule depends on survive (two bills with the same account still
 * share an account, two different accounts still differ, an invalid account stays invalid, a mixed-script payee stays mixed-script), so
 * the same audit gives the same findings. Pattern-based leak scan before anything is returned. Local only.
 */
import { canonicalize } from "./canonical-json";
import { hasMixedScriptHomograph, isValidIban, normalizeIban } from "./iban-guard";
import { matcher, hasPrivate, privateTerms } from "./redact";
import { redactForShare } from "../security/share-redact";
import type { Audits } from "./data/selectors";
import { RULESET_VERSION } from "./export-pack";
import { sha256Canonical } from "./tamper-log";
import type { AppState, Invoice, PayDetails, RecoveryRecord, Vendor } from "./types";

export const FIXTURE_SCHEMA = 1;

function aliaser(prefix: string, pad = 0) {
  const m = new Map<string, string>();
  return (key: string): string => { let v = m.get(key); if (v === undefined) { v = `${prefix}${String(m.size + 1).padStart(pad, "0")}`; m.set(key, v); } return v; };
}

/** A same-length digit string that differs from the original at every digit and has not been handed out before. Letters stay, so a country prefix keeps its shape. */
function shifted(orig: string, used: Set<string>): string {
  for (let k = 1; k < 10; k++) {
    const out = orig.replace(/\d/g, (d) => String((Number(d) + k) % 10));
    if (!used.has(out) && out !== orig) { used.add(out); return out; }
  }
  const out = orig.replace(/\d/g, "7") + "";
  used.add(out);
  return out;
}

const ibanCheck = (country: string, bban: string): string => {
  for (let c = 2; c <= 98; c++) { const iban = `${country}${String(c).padStart(2, "0")}${bban}`; if (isValidIban(iban)) return iban; }
  return `${country}00${bban}`;
};

export function sanitizeFixture(state: AppState, audits: Audits = {}): { fixture: Fixture; leaks: string[] } {
  const vendorId = aliaser("v"), vendorName = aliaser("Vendor "), invId = aliaser("i"), prefixAlias = aliaser("N"), caseId = aliaser("c"), creditRec = aliaser("cr"), eventId = aliaser("e");
  // Invoice numbers keep their shape: the same vendor and prefix stay one series, equal numbers stay equal, and the numeric tail keeps its order
  // and gaps (it is counted from the lowest in its series), because the sequence rules read exactly that. The prefix itself is replaced.
  const NUM = /^(.*?)(\d+)$/, seriesKey = (i: Pick<Invoice, "vendorId" | "number">) => { const m = NUM.exec(i.number.trim().toLowerCase()); return `${i.vendorId}\u0001${m ? m[1] : i.number.trim().toLowerCase()}`; };
  const lowest = new Map<string, bigint>();
  for (const i of state.invoices) { const m = NUM.exec(i.number.trim()); if (m) { const k = seriesKey(i), v = BigInt(m[2]); if (!lowest.has(k) || v < lowest.get(k)!) lowest.set(k, v); } }
  const invNo = (i: Pick<Invoice, "vendorId" | "number">): string => {
    const m = NUM.exec(i.number.trim()), k = seriesKey(i), series = prefixAlias(k);
    if (!m) return `${series}-x${prefixAlias(`${k}\u0001${i.number.trim().toLowerCase()}`).slice(1)}`;
    return `${series}-${(BigInt(m[2]) - lowest.get(k)! + BigInt(1)).toString().padStart(m[2].length, "0")}`;
  };
  const ibanMap = new Map<string, string>(), swiftMap = new Map<string, string>(), taxMap = new Map<string, string>(), mailMap = new Map<string, string>(), payeeMap = new Map<string, string>();
  const usedTax = new Set<string>();

  const digitsMap = new Map<string, string>();
  const fakeDigits = (orig: string): string => pick(digitsMap, orig, () => String(digitsMap.size + 1).padStart(Math.max(orig.length, 6), "7")); // same part, same alias; different parts differ
  const fakeIban = (raw: string): string => {
    const n = normalizeIban(raw);
    return pick(ibanMap, n, () => {
      const len = Math.max(n.length, 15), body = String(ibanMap.size + 1).padStart(len - 4, "0");
      const country = n.slice(0, 2).replace(/[^A-Z]/g, "X").padEnd(2, "X");
      const valid = ibanCheck(country, body);
      if (isValidIban(n)) return valid;
      for (let c = 2; c <= 98; c++) { const bad = `${country}${String(c).padStart(2, "0")}${body}`; if (!isValidIban(bad)) return bad; } // an invalid account stays invalid
      return `${country}00${body}`;
    });
  };
  const pick = <T,>(map: Map<string, T>, key: string, make: () => T): T => { let v = map.get(key); if (v === undefined) { v = make(); map.set(key, v); } return v; };
  const payDetails = (d: PayDetails | undefined): PayDetails | undefined => {
    if (!d) return undefined;
    const o: PayDetails = {};
    if (d.iban) { o.iban = fakeIban(d.iban); o.accountSuffix = o.iban.slice(-4); }
    else if (d.accountSuffix) o.accountSuffix = fakeDigits(d.accountSuffix.replace(/\D/g, "")).slice(-4);
    if (d.method) o.method = d.method;
    if (d.payee) o.payee = pick(payeeMap, d.payee, () => `${hasMixedScriptHomograph(d.payee!) ? "P\u0430yee" : "Payee"} ${payeeMap.size + 1}`);
    if (d.swift) { const s = d.swift.toUpperCase(); o.swift = `${pick(swiftMap, s.slice(0, 8), () => `BANK${s.slice(4, 6)}${String(swiftMap.size + 1).padStart(2, "0")}`)}${s.slice(8)}`; }
    if (d.account) o.account = d.account.split("|").map((part) => (part ? fakeDigits(part) : part)).join("|");
    if (d.taxId) o.taxId = pick(taxMap, d.taxId, () => shifted(d.taxId!, usedTax));
    if (d.remitEmail) o.remitEmail = pick(mailMap, d.remitEmail, () => `remit${mailMap.size + 1}@example.invalid`);
    return o;
  };

  const terms = [...privateTerms(state), ...state.vendors.map((v) => v.name), ...state.invoices.map((i) => i.vendorName)].map((t) => t.trim()).filter((t) => t.length >= 3);
  const res = matcher([...new Set(terms)].sort((a, b) => b.length - a.length));
  const text = (t: string | undefined): string | undefined => (t ? redactForShare(t, state).replace(res[0], "[name]") : undefined);

  const vendors: FixtureVendor[] = state.vendors.map((v: Vendor) => ({ id: vendorId(v.id), name: vendorName(v.id), category: v.category, billing: v.billing, ...(v.expectedAmount ? { expectedAmount: v.expectedAmount, expectedCurrency: v.expectedCurrency } : {}), monitoring: { enabled: v.monitoring.enabled, notify: false } }));
  const vendorOf = (inv: Pick<Invoice, "vendorId">) => vendorId(inv.vendorId);

  const invoices = state.invoices.map((i, idx): Invoice => {
    const med = !!i.medical, id = invId(i.id);
    return {
      id, vendorId: vendorOf(i), vendorName: vendorName(i.vendorId), number: invNo(i), date: i.date, dueDate: i.dueDate, currency: i.currency,
      lineItems: i.lineItems.map((l, k) => ({ id: `${id}-l${k + 1}`, description: med ? `Medical item ${k + 1}` : (text(l.description) ?? ""), quantity: l.quantity, unitPrice: l.unitPrice, total: l.total, kind: l.kind, ...(l.taxRate !== undefined ? { taxRate: l.taxRate } : {}), ...(l.action ? { action: l.action } : {}) })),
      subtotal: i.subtotal, discounts: i.discounts, fees: i.fees, taxAmount: i.taxAmount, ...(i.taxRate !== undefined ? { taxRate: i.taxRate } : {}), total: i.total,
      paymentStatus: i.paymentStatus, source: "upload", createdAt: idx + 1,
      ...(med ? { medical: true } : {}), ...(i.isCredit ? { isCredit: true } : {}), ...(i.paidAmount ? { paidAmount: i.paidAmount } : {}),
      ...(i.fx ? { fx: i.fx } : {}), ...(i.fxCharged ? { fxCharged: i.fxCharged } : {}), ...(i.retention ? { retention: i.retention } : {}),
      ...(i.paidOn ? { paidOn: i.paidOn } : {}), ...(i.postedOn ? { postedOn: i.postedOn } : {}), ...(i.settledOn ? { settledOn: i.settledOn } : {}), ...(i.recordKind ? { recordKind: i.recordKind } : {}),
      ...(i.paymentTerms && !med ? { paymentTerms: text(i.paymentTerms) } : {}),
      ...(i.voided ? { voided: { on: i.voided.on, ...(i.voided.supersededBy ? { supersededBy: invId(i.voided.supersededBy) } : {}) } } : {}),
      ...(i.payDetails ? { payDetails: payDetails(i.payDetails) } : {}),
    } as Invoice;
  });

  const recovery = state.recovery.map((r: RecoveryRecord) => ({
    id: caseId(r.id), vendorId: vendorId(r.vendorId), vendorName: vendorName(r.vendorId), ...(r.invoiceId ? { invoiceId: invId(r.invoiceId) } : {}), title: "Case", amount: r.amount, currency: r.currency, status: r.status,
    ...(r.confirmedAmount ? { confirmedAmount: r.confirmedAmount } : {}), ...(r.recoveredAmount ? { recoveredAmount: r.recoveredAmount } : {}), ...(r.appliedAmount ? { appliedAmount: r.appliedAmount } : {}),
    createdAt: r.createdAt, updatedAt: r.updatedAt, notes: "",
    events: (r.events ?? []).map((e) => ({ id: eventId(e.id), at: e.at, kind: e.kind, text: "", ...(e.amount ? { amount: e.amount } : {}), ...(e.date ? { date: e.date } : {}), ...(e.from ? { from: e.from } : {}), ...(e.to ? { to: e.to } : {}), ...(e.outcome ? { outcome: e.outcome } : {}) })),
  }));

  const credits = state.credits.map((c) => ({ id: creditRec(c.id), creditId: invId(c.creditId), ...(c.relatedInvoiceId ? { relatedInvoiceId: invId(c.relatedInvoiceId) } : {}),
    events: c.events.map((e) => ({ id: eventId(e.id), at: e.at, kind: e.kind, text: "", ...(e.amount ? { amount: e.amount } : {}), ...(e.date ? { date: e.date } : {}), ...(e.invoiceId ? { invoiceId: invId(e.invoiceId) } : {}), ...(e.reverses ? { reverses: eventId(e.reverses) } : {}) })) }));

  // What the engine reported for each bill, so a regression test can compare its own output with it. Text is not carried over.
  const expected = state.invoices.flatMap((i) => (audits[i.id]?.findings ?? []).map((f) => ({ invoice: invId(i.id), rule: f.ruleId, severity: f.severity, atRisk: f.amountAtRisk, decision: state.decisions[f.id] ?? "open" })))
    .sort((a, b) => (a.invoice + a.rule + a.atRisk < b.invoice + b.rule + b.atRisk ? -1 : 1));

  const fixture: Fixture = { kind: "overbill-sanitized-fixture", schema: FIXTURE_SCHEMA, rulesetVersion: RULESET_VERSION, vendors, invoices, recovery, credits, expected,
    note: "Names, numbers, accounts, emails and free text are replaced with aliases; medical details are removed. Amounts, dates and structure are kept. Contract terms are not included." };

  // Leak scan on what will be written: any private term, IBAN, email or phone from the real books still present.
  const out = JSON.stringify(fixture);
  const leaks = [...new Set([...terms.filter((t) => hasPrivate(out, [new RegExp(`(?<![\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu")])), ...[...ibanMap.keys()].filter((n) => out.replace(/\s/g, "").toUpperCase().includes(n)), ...(out.match(/[\p{L}\p{N}._%+-]+@(?!example\.invalid)[\p{L}\p{N}.-]+\.\p{L}{2,}/gu) ?? [])])];
  return { fixture, leaks };
}

export interface FixtureVendor { id: string; name: string; category: Vendor["category"]; billing: Vendor["billing"]; expectedAmount?: string; expectedCurrency?: Vendor["expectedCurrency"]; monitoring: { enabled: boolean; notify: boolean } }
export interface Fixture {
  kind: "overbill-sanitized-fixture"; schema: number; rulesetVersion: string;
  vendors: FixtureVendor[]; invoices: Invoice[]; recovery: unknown[]; credits: unknown[];
  expected: { invoice: string; rule: string; severity: string; atRisk: string; decision: string }[];
  note: string; digest?: string;
}

export type FixtureResult = { ok: true; json: string; digest: string } | { ok: false; leaks: string[] };

/** The fixture as canonical JSON with its own SHA-256, or the list of things that would still have leaked (nothing is produced then). */
export async function exportFixture(state: AppState, audits: Audits = {}): Promise<FixtureResult> {
  const { fixture, leaks } = sanitizeFixture(state, audits);
  if (leaks.length) return { ok: false, leaks };
  const digest = await sha256Canonical(fixture);
  return { ok: true, digest, json: JSON.stringify(JSON.parse(canonicalize({ ...fixture, digest })), null, 2) };
}
