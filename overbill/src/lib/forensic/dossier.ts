/**
 * Evidence and clawback dossier: one structured, audit-ready record per high-value discrepancy, with the exact minor-unit arithmetic,
 * the baseline each claim is measured against, snippets from the source file and where the recovery case stands. Built on this device.
 * Totals are kept per currency in integer minor units and never converted or merged.
 */
import { canonicalize } from "../canonical-json";
import { hash53 } from "../audit/fast-path";
import { toMinor } from "../engine/minor";
import { exhibitHtml, writer } from "../exhibit";
import { matcher, privateTerms, scrubData } from "../redact";
import type { AppState, AuditFinding, Invoice, RecoveryRecord, RecoveryStatus } from "../types";
import type { Breach } from "./contract-audit";
import type { CrossHit, Entity } from "./cross-entity";
import { minorStr, oneUnit, show } from "./money";
import type { RailScore } from "./rail-signals";

export type DossierSource = "contract" | "rail" | "cross_entity" | "audit";
export type DossierStatus = RecoveryStatus | "not_started";
export interface DossierItem {
  id: string; source: DossierSource; title: string; vendorName: string; entityName?: string; currency: string;
  invoices: { id: string; number: string; date: string; total: string }[];
  /** Integer minor units, as strings. */
  claimMinor: string; expectedMinor?: string; actualMinor?: string;
  /** One exact step per line, e.g. "10 × (2.000000 − 1.500000) = 5.00 EUR". */
  math: string[]; baselines: string[]; snippets: { file?: string; field: string; text: string }[];
  status: DossierStatus; recoveredMinor: string; outstandingMinor: string; caseId?: string;
}
export interface Dossier { generatedOn: string; thresholdMinor: Record<string, string>; items: DossierItem[]; totals: { currency: string; claimMinor: string; recoveredMinor: string; outstandingMinor: string }[]; fingerprint: string }

export interface DossierInput {
  state: AppState; today: string;
  breaches?: Breach[]; cross?: CrossHit[]; rails?: Record<string, RailScore>; findings?: AuditFinding[];
  /** Other workspaces' books, so a cross-entity item can quote the other side's file. */
  entities?: Entity[];
}

const STAGE: Record<DossierStatus, number> = { not_started: 0, dismissed: 1, flagged: 2, disputed: 3, vendor_responded: 4, credit_issued: 5, recovered: 6 };
const clip = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 240);
const big = (s: string | undefined): bigint => (s ? BigInt(s) : BigInt(0));

/** The claim size from which a discrepancy is "high-value", per currency: the person's setting, else 500 whole units. */
export function thresholdFor(state: AppState, currency: string): bigint {
  const set = state.forensic?.highValue?.[currency];
  return set ? toMinor(set, currency) : oneUnit(currency) * BigInt(500);
}

function snippetsOf(inv: Invoice | undefined, needles: string[]): DossierItem["snippets"] {
  const s = inv?.origin?.snippets ?? [];
  const low = needles.map((n) => n.toLowerCase()).filter(Boolean);
  const hit = s.filter((x) => low.some((n) => x.text.toLowerCase().includes(n)));
  return (hit.length ? hit : s).slice(0, 4).map((x) => ({ ...(inv?.origin?.file ? { file: inv.origin.file } : {}), field: x.field, text: clip(x.text) }));
}

function caseFor(recs: RecoveryRecord[], invoiceIds: string[], findingId?: string): RecoveryRecord | undefined {
  const m = recs.filter((r) => (findingId && r.findingId === findingId) || (r.invoiceId && invoiceIds.includes(r.invoiceId)));
  return m.sort((a, b) => STAGE[b.status] - STAGE[a.status])[0];
}

export function buildDossier(inp: DossierInput): Dossier {
  const { state } = inp, byId = new Map(state.invoices.map((i) => [i.id, i]));
  const other = (e: string, i: string) => inp.entities?.find((x) => x.id === e)?.invoices.find((v) => v.id === i);
  const pending: Omit<DossierItem, "status" | "recoveredMinor" | "outstandingMinor" | "caseId">[] = [];
  const inv = (i: Invoice) => ({ id: i.id, number: i.number, date: i.date, total: i.total });

  for (const b of inp.breaches ?? []) {
    const i = byId.get(b.invoiceId);
    if (!i) continue;
    const line = i.lineItems.find((l) => l.id === b.lineId);
    pending.push({ id: b.id, source: "contract", title: b.title, vendorName: i.vendorName, currency: b.currency, invoices: [inv(i)], claimMinor: b.overMinor, expectedMinor: b.expectedMinor, actualMinor: b.actualMinor,
      math: [`Billed ${b.actualMinor} minor units; contract allows ${b.expectedMinor}; difference ${b.overMinor} = ${show(BigInt(b.overMinor), b.currency)}.`, b.detail],
      baselines: [b.baseline.text], snippets: snippetsOf(i, [line?.description ?? "", i.number]) });
  }
  for (const h of inp.cross ?? []) {
    const refs = h.refs.map((r) => ({ r, i: other(r.entityId, r.invoiceId) ?? byId.get(r.invoiceId) }));
    pending.push({ id: h.id, source: "cross_entity", title: h.title, vendorName: h.vendorName, entityName: [...new Set(h.refs.map((r) => r.entityName))].join(" / "), currency: h.currency,
      invoices: h.refs.map((r) => ({ id: r.invoiceId, number: r.number, date: r.date, total: r.total })), claimMinor: h.claimMinor, math: [`Claim ${h.claimMinor} minor units = ${show(BigInt(h.claimMinor), h.currency)}.`, h.detail], baselines: h.baseline ? [h.baseline] : [],
      snippets: refs.flatMap(({ r, i }) => snippetsOf(i, [r.number]).map((s) => ({ ...s, text: `[${r.entityName}] ${s.text}` }))).slice(0, 6) });
  }
  for (const r of Object.values(inp.rails ?? {})) {
    if (!r.requiresReview) continue;
    const i = byId.get(r.invoiceId);
    if (!i) continue;
    const total = toMinor(i.total, i.currency), paid = i.paymentStatus === "paid";
    pending.push({ id: `rail:${r.invoiceId}`, source: "rail", title: `Payment-rail anomaly on ${i.number} (score ${r.score})`, vendorName: i.vendorName, currency: i.currency, invoices: [inv(i)], claimMinor: paid ? minorStr(total) : "0", actualMinor: minorStr(total),
      math: [paid ? `Paid bill ${show(total, i.currency)} sent to details that differ from the vendor's history: exposure equals the bill.` : `Unpaid bill ${show(total, i.currency)} held; nothing to claim yet.`, ...r.signals.map((s) => `${s.kind}: ${s.text}`)],
      baselines: r.signals.flatMap((s) => s.evidence), snippets: snippetsOf(i, ["iban", "account", "bank", i.payDetails?.iban ?? ""]) });
  }
  for (const f of inp.findings ?? []) {
    const i = byId.get(f.invoiceId);
    if (!i || f.informational) continue;
    pending.push({ id: f.id, source: "audit", title: f.title, vendorName: i.vendorName, currency: i.currency, invoices: [inv(i)], claimMinor: minorStr(toMinor(f.amountAtRisk, i.currency)), expectedMinor: f.expected, actualMinor: f.actual,
      math: [`Expected ${f.expected}; billed ${f.actual}; difference ${f.difference}; amount at risk ${f.amountAtRisk} ${i.currency} (${minorStr(toMinor(f.amountAtRisk, i.currency))} minor units).`], baselines: f.evidence, snippets: snippetsOf(i, [f.title, i.number]) });
  }

  const items: DossierItem[] = [];
  for (const p of pending) {
    const claim = big(p.claimMinor), exposure = big(p.actualMinor && /^\d+$/.test(p.actualMinor) ? p.actualMinor : "0");
    const limit = thresholdFor(state, p.currency);
    if (claim < limit && !(p.source === "rail" && exposure >= limit)) continue;
    const rec = caseFor(state.recovery, p.invoices.map((i) => i.id), p.source === "audit" ? p.id : undefined);
    const recovered = rec?.recoveredAmount ? toMinor(rec.recoveredAmount, p.currency) : BigInt(0);
    const outstanding = claim > recovered ? claim - recovered : BigInt(0);
    items.push({ ...p, status: rec?.status ?? "not_started", recoveredMinor: minorStr(recovered), outstandingMinor: minorStr(outstanding), ...(rec ? { caseId: rec.id } : {}) });
  }
  items.sort((a, b) => (big(b.claimMinor) > big(a.claimMinor) ? 1 : big(b.claimMinor) < big(a.claimMinor) ? -1 : a.id.localeCompare(b.id)));

  const cur = new Map<string, { c: bigint; r: bigint; o: bigint }>();
  for (const it of items) { const t = cur.get(it.currency) ?? { c: BigInt(0), r: BigInt(0), o: BigInt(0) }; cur.set(it.currency, { c: t.c + big(it.claimMinor), r: t.r + big(it.recoveredMinor), o: t.o + big(it.outstandingMinor) }); }
  const totals = [...cur].sort(([a], [b]) => a.localeCompare(b)).map(([currency, t]) => ({ currency, claimMinor: minorStr(t.c), recoveredMinor: minorStr(t.r), outstandingMinor: minorStr(t.o) }));
  const thresholdMinor = Object.fromEntries([...new Set(items.map((i) => i.currency))].map((c) => [c, minorStr(thresholdFor(state, c))]));
  const body = { generatedOn: inp.today, thresholdMinor, items, totals };
  return { ...body, fingerprint: hash53(canonicalize(body)) };
}

/** Machine-readable copy: canonical JSON, so the same dossier always produces the same bytes. */
export const dossierJson = (d: Dossier, hide?: AppState): string => {
  if (!hide) return canonicalize(d);
  const { fingerprint: _full, ...rest } = d; // the fingerprint is of the unmasked text, so it would not match this copy
  return canonicalize(scrubData({ ...rest, redacted: true }, matcher(privateTerms(hide))));
};

export function dossierHtml(d: Dossier, state: AppState, opts: { redact?: boolean; now?: Date } = {}): string {
  const w = writer(state, opts.redact === true), { e } = w;
  const money = (m: string | undefined, c: string) => (m === undefined || !/^-?\d+$/.test(m) ? "-" : show(BigInt(m), c));
  const summary = d.totals.length
    ? w.table(["Currency", "Claimed", "Recovered", "Outstanding"], d.totals.map((t) => [t.currency, money(t.claimMinor, t.currency), money(t.recoveredMinor, t.currency), money(t.outstandingMinor, t.currency)]), { numeric: [1, 2, 3] })
    : `<p>No discrepancy reached the high-value limit.</p>`;
  const sections = [{ title: "Summary by currency", body: `${summary}<p class="s">Amounts are exact minor units per currency; currencies are never converted or added together. Limit per currency: ${e(Object.entries(d.thresholdMinor).map(([c, m]) => money(m, c)).join(", ") || "none reached")}.</p>` },
    ...d.items.map((it) => ({ title: `${it.title}`, body:
      w.table(["Item", "Value"], [["Vendor", it.vendorName], ...(it.entityName ? [["Entities", it.entityName]] : []), ["Source", it.source.replace("_", " ")], ["Claim", money(it.claimMinor, it.currency)], ["Recovered", money(it.recoveredMinor, it.currency)], ["Outstanding", money(it.outstandingMinor, it.currency)], ["Recovery status", it.status.replace("_", " ")], ["Bills", it.invoices.map((i) => `${i.number} (${i.date}, ${i.total})`).join("; ")]]) +
      `<h3>Exact arithmetic</h3><ul>${it.math.map((m) => `<li>${e(m)}</li>`).join("")}</ul>` +
      (it.baselines.length ? `<h3>Baseline</h3><ul>${it.baselines.map((m) => `<li>${e(m)}</li>`).join("")}</ul>` : "") +
      (it.snippets.length ? `<h3>Source snippets</h3><ul>${it.snippets.map((s) => `<li class="src">${e(s.file ?? "source")} · ${e(s.field)}: ${e(s.text)}</li>`).join("")}</ul>` : `<p class="s">No source snippet was kept for this bill (it was typed in or read before snippets were saved).</p>`) })),
  ];
  return exhibitHtml({ title: "Evidence and clawback dossier", subtitle: `${d.items.length} high-value discrepanc${d.items.length === 1 ? "y" : "ies"}`, sections, redacted: w.redacted, w, now: opts.now ?? new Date(d.generatedOn),
    note: `Prepared by the person who holds these books. Claims are the bill's own figures set against a stated baseline; they are requests, not findings of fact. Dossier fingerprint ${d.fingerprint}.` });
}
