/**
 * A copy of the workspace safe to hand to someone debugging the checks: vendor, account, invoice and person identifiers
 * are replaced, free text is removed, and amounts, dates, quantities and the links between records are kept.
 * Pattern-based for line descriptions, and invoice numbers are only scrambled, so it should still be treated with care.
 */
import type { AppState, Invoice } from "../types";
import { matcher, privateTerms } from "../redact";
import { normalizeInvoiceNumber, normalizeVendor } from "../audit/normalize";
import { baselinePolicy } from "../credits";
import { visitKey } from "../medical-tracking";
import { auditAllUncached, today, type Audits } from "./selectors";

const HIDDEN = "[redacted]";
const pad = (n: number) => String(n).padStart(4, "0");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** New ids in the same sort order as the old ones, because ties between bills are broken by id. */
function renumber(ids: string[], prefix: string): (id: string) => string {
  const map = new Map([...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((id, n) => [id, `${prefix}-${pad(n + 1)}`]));
  // An id that points at nothing (a deleted record) still gets a stand-in rather than leaking.
  return (id) => map.get(id) ?? (map.set(id, `${prefix}-x${pad(map.size + 1)}`), map.get(id)!);
}

/** One random swap table per export for letters and digits. Equal numbers stay equal and one-character slips stay one-character slips. */
function scrambler(random: () => number): (n: string) => string {
  const shuffle = (s: string) => { const a = [...s]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.join(""); };
  const digits = `0${shuffle("123456789")}`, letters = shuffle("abcdefghijklmnopqrstuvwxyz");
  return (n) => {
    const label = /^\s*(?:(?:invoice|inv)(?=\b|\d|[:#.-])(?:\s*(?:no\.?|number))?|no\.?(?=\s|\d)|number(?=\s|\d))?\s*[:#.-]*\s*/i.exec(n)?.[0] ?? "";
    return label + n.slice(label.length).replace(/\d/g, (d) => digits[Number(d)]).replace(/[a-z]/gi, (c) => { const x = letters[c.toLowerCase().charCodeAt(0) - 97] ?? "x"; return c === c.toLowerCase() ? x : x.toUpperCase(); }).replace(/[^\x00-\x7f]/g, "x");
  };
}

const ruleOf = (invoiceId: string, findingId: string) => findingId.slice(invoiceId.length + 1).split(":")[0];

export interface Fidelity { findings: number; matched: number }
export interface RedactedBundle { state: AppState; audits: Audits; fidelity: Fidelity }

export function redactState(s: AppState, random: () => number = Math.random, asOf = today()): RedactedBundle {
  const vendorId = renumber([...s.vendors.map((v) => v.id), ...s.invoices.map((i) => i.vendorId)], "v");
  const invoiceId = renumber(s.invoices.map((i) => i.id), "inv");
  const caseId = renumber(s.recovery.map((r) => r.id), "case");
  const rateId = renumber(s.contractRates.map((r) => r.id), "rate");

  const names = new Map<string, string>(); // normalised vendor name -> stand-in
  const vendorName = (n: string) => { const k = normalizeVendor(n); let v = names.get(k); if (!v) names.set(k, (v = `Vendor ${pad(names.size + 1)}`)); return v; };
  const allNames = [...s.vendors.map((v) => v.name), ...s.invoices.map((i) => i.vendorName), ...s.recovery.map((r) => r.vendorName)];
  allNames.forEach(vendorName);
  const nameRes = [...new Set(allNames.map((n) => n.trim()).filter((n) => n.length >= 3))].sort((a, b) => b.length - a.length)
    .map((n) => [new RegExp(`(?<![\\p{L}\\p{N}])${escape(n)}(?![\\p{L}\\p{N}])`, "giu"), vendorName(n)] as const);
  const refs = new Map<string, string>(); // distinct hidden values stay distinct, so line matching still works
  const visitStandIn = (label: string) => ref(visitKey(label)); // same wording in any case or spacing gets one stand-in, and statements find their bills again
  const ref = (m: string) => { const k = m.toLowerCase(); let v = refs.get(k); if (!v) refs.set(k, (v = `REF${pad(refs.size + 1)}`)); return v; };
  const patterns = matcher(privateTerms(s));
  const mask = (t: string) => patterns.reduce((x, r) => x.replace(r, ref), nameRes.reduce((x, [r, to]) => x.replace(r, to), t));

  const number = scrambler(random);
  const lineIds = new Map<string, (id: string) => string>();
  const lineId = (inv: Invoice, id: string) => { let f = lineIds.get(inv.id); if (!f) lineIds.set(inv.id, (f = renumber(inv.lineItems.map((l) => l.id), `${invoiceId(inv.id)}-l`))); return f(id); };

  const invoices: Invoice[] = s.invoices.map((i) => {
    const { edits: _e, readNotes: _r, ...keep } = i; void _e; void _r;
    return { ...keep, id: invoiceId(i.id), vendorId: vendorId(i.vendorId), vendorName: vendorName(i.vendorName), number: normalizeInvoiceNumber(i.number) ? number(i.number) : i.number.trim() && HIDDEN,
      lineItems: i.lineItems.map((l) => ({ ...l, id: lineId(i, l.id), description: mask(l.description).slice(0, 300) })) };
  });

  // Finding ids: first keep only the bill and the rule (enough for price baselines), then pair with the real ids after auditing.
  const owner = (findingId: string) => s.invoices.filter((i) => findingId.startsWith(`${i.id}:`)).sort((a, b) => b.id.length - a.id.length)[0]?.id;
  const standIn = new Map<string, string>();
  Object.keys(s.decisions).forEach((f, n) => { const o = owner(f); if (o) standIn.set(f, `${invoiceId(o)}:${ruleOf(o, f)}:hidden-${n}`); });
  const byFinding = <T,>(m: Record<string, T> | undefined, ids: Map<string, string>) => Object.fromEntries(Object.entries(m ?? {}).flatMap(([k, v]) => (ids.has(k) ? [[ids.get(k)!, v]] : [])));

  const build = (ids: Map<string, string>): AppState => ({
    version: 1,
    user: { id: "user", name: "", email: "", company: "" },
    vendors: s.vendors.map((v) => ({ ...v, id: vendorId(v.id), name: vendorName(v.name), ...(v.contract ? { contract: { ...v.contract,
      ...(v.contract.tariffs ? { tariffs: v.contract.tariffs.map((t) => ({ ...t, match: mask(t.match).slice(0, 120) })) } : {}),
      ...(v.contract.usage ? { usage: v.contract.usage.map((u) => ({ ...u, match: mask(u.match).slice(0, 120) })) } : {}) } } : {}) })),
    invoices,
    contractRates: s.contractRates.map(({ note, ...r }) => ({ ...r, ...(note ? { note: HIDDEN } : {}), id: rateId(r.id), vendorId: vendorId(r.vendorId), match: mask(r.match).slice(0, 200), unit: mask(r.unit).slice(0, 50) })),
    recovery: s.recovery.map((r, n) => ({ ...r, id: caseId(r.id), vendorId: vendorId(r.vendorId), vendorName: vendorName(r.vendorName), title: `Case ${pad(n + 1)}`, notes: "",
      invoiceId: r.invoiceId && invoiceId(r.invoiceId), findingId: r.findingId ? ids.get(r.findingId) : undefined, nextStep: r.nextStep && HIDDEN,
      deadline: r.deadline && { date: r.deadline.date, label: HIDDEN, source: HIDDEN },
      events: r.events?.map((e, i) => ({ ...e, id: `${caseId(r.id)}-e${i}`, text: HIDDEN, reference: e.reference && HIDDEN })) })),
    credits: s.credits.map((c, n) => {
      const events = new Map(c.events.map((e, i) => [e.id, `credit-${n}-e${i}`]));
      return { id: `credit-${pad(n + 1)}`, creditId: invoiceId(c.creditId), relatedInvoiceId: c.relatedInvoiceId && invoiceId(c.relatedInvoiceId),
        events: c.events.map((e) => ({ ...e, id: events.get(e.id)!, text: HIDDEN, reference: e.reference && HIDDEN, invoiceId: e.invoiceId && invoiceId(e.invoiceId), caseId: e.caseId && caseId(e.caseId), invoiceLabel: e.invoiceLabel && HIDDEN, reverses: e.reverses && events.get(e.reverses) })) };
    }),
    decisions: byFinding(s.decisions, ids),
    triage: Object.fromEntries(Object.entries(s.triage ?? {}).map(([k, v]) => [invoiceId(k), v])),
    snoozes: Object.fromEntries(Object.entries(s.snoozes ?? {}).map(([k, v]) => [k.startsWith("inv:") ? `inv:${invoiceId(k.slice(4))}` : `case:${caseId(k.slice(5))}`, v])),
    recalibrations: Object.fromEntries(Object.entries(s.recalibrations ?? {}).map(([k, v]) => { const [id, cur] = k.split("|"); return [`${vendorId(id)}|${cur}`, v]; })),
    plan: s.plan && { ...s.plan, vendorIds: s.plan.vendorIds.map(vendorId) },
    medicalPlan: s.medicalPlan,
    medicalVisits: s.medicalVisits && Object.fromEntries(Object.entries(s.medicalVisits).map(([k, v]) => [visitKey(visitStandIn(k)), { ...v, label: HIDDEN }])),
    medicalBills: Object.fromEntries(Object.entries(s.medicalBills ?? {}).map(([k, b]) => { const { forPerson: _p, ...m } = b; void _p; return [invoiceId(k), { ...m,
      visit: m.visit && visitStandIn(m.visit), eobLines: m.eobLines?.map((l, i) => ({ ...l, id: `eob-${i}`, label: mask(l.label).slice(0, 120) })),
      requests: m.requests?.map((r, i) => ({ ...r, id: `req-${i}` })), deadlines: m.deadlines.map((d, i) => ({ ...d, id: `dl-${i}`, label: HIDDEN, source: HIDDEN })) }]; })),
    settings: { ...s.settings, exceptions: s.settings.exceptions.map((e, i) => ({ ...e, id: `ex-${i}`, vendorId: vendorId(e.vendorId), reason: HIDDEN })) },
  });

  const run = (x: AppState) => auditAllUncached(x, baselinePolicy(x), asOf);
  const before = run(s);
  const draft = run(build(standIn));
  const ids = new Map(standIn);
  for (const [oldId, a] of Object.entries(before)) {
    const b = draft[invoiceId(oldId)];
    const used = new Map<string, number>();
    for (const f of a.findings) {
      const n = used.get(f.ruleId) ?? 0;
      used.set(f.ruleId, n + 1);
      const match = b?.findings.filter((x) => x.ruleId === f.ruleId)[n];
      if (match) ids.set(f.id, match.id);
    }
  }
  const state = build(ids);
  const audits = run(state);
  const shape = (f: { ruleId: string; classification: string; amountAtRisk: string }) => `${f.ruleId}|${f.classification}|${f.amountAtRisk}`;
  const fidelity: Fidelity = { findings: 0, matched: 0 };
  for (const [oldId, a] of Object.entries(before)) {
    const left = (audits[invoiceId(oldId)]?.findings ?? []).map(shape);
    fidelity.findings += a.findings.length;
    for (const f of a.findings) { const at = left.indexOf(shape(f)); if (at >= 0) { left.splice(at, 1); fidelity.matched++; } }
  }
  return { state, audits, fidelity };
}

/** The file: a normal backup (so it can be opened as one) plus a note of what it is and the findings by rule and amount. */
export function redactedBundleText(s: AppState): { text: string; fidelity: Fidelity } {
  const { state, audits, fidelity } = redactState(s);
  const findings = Object.values(audits).flatMap((a) => a.findings.map((f) => ({ invoiceId: a.invoiceId, ruleId: f.ruleId, classification: f.classification, amountAtRisk: f.amountAtRisk })));
  return { text: JSON.stringify({ ...state, redacted: true, fidelity, findings }, null, 2), fidelity };
}
