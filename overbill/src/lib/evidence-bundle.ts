/** One printable summary for every open finding on a bill: lines, maths, earlier prices, and the person's own notes. */
import { filled } from "./evidence";
import { D, formatMoney } from "./audit/money";
import { balanceDue, converted } from "./bill-ops";
import { isTaxInclusive } from "./audit/rules/util";
import { boundText, disputeBounds } from "./calibration/bounds";
import type { DisputeInterval } from "./engine/shadow-ledger";
import type { Signal } from "./longitudinal";
import { exhibitHtml, writer, type ExhibitSection } from "./exhibit";
import { dayOf } from "./calendar-date";
import type { AppState, AuditFinding, FindingDecision, Invoice, RecoveryRecord } from "./types";

export interface BundleInput {
  invoice: Invoice;
  findings: AuditFinding[];
  history: Invoice[];
  reasons?: Record<string, string>;
  cases: RecoveryRecord[];
  note?: string;
  decisions?: Record<string, FindingDecision>;
  /** Every finding on the bill, dismissed ones too, so the timeline can name each decision. */
  allFindings?: AuditFinding[];
  /** Multi-bill checks that involve this bill. */
  signals?: Signal[];
  /** The range under each reading of any doubtful figure, when there is one. */
  interval?: DisputeInterval | null;
}

/** Every line and the totals recomputed to the cent, so a reader can check the sums without trusting the findings. */
export function centCheck(i: Invoice): { lines: { description: string; computed: string; stated: string; difference: string }[]; totals: { label: string; computed: string; stated: string; difference: string }[] } {
  const cents = (v: ReturnType<typeof D>) => v.toDecimalPlaces(2).toFixed(2);
  const row = (computed: ReturnType<typeof D>, stated: string) => ({ computed: cents(computed), stated: cents(D(stated)), difference: cents(D(stated).minus(computed.toDecimalPlaces(2))) });
  const sumOf = (kind: "item" | "fee") => i.lineItems.filter((l) => l.kind === kind).reduce((a, l) => a.plus(D(l.total)), D(0));
  const net = D(i.subtotal).minus(D(i.discounts)).plus(D(i.fees));
  const added = net.plus(D(i.taxAmount));
  // Only when the lines already reach the total are prices taken to include tax; a wrong total is never explained away that way.
  const inclusive = isTaxInclusive(i, D("0.02"));
  return {
    lines: i.lineItems.map((l) => ({ description: l.description, ...row(D(l.quantity).times(D(l.unitPrice)), l.total) })),
    totals: [
      { label: "Subtotal (item lines)", ...row(sumOf("item"), i.subtotal) },
      { label: "Fees (fee lines)", ...row(sumOf("fee"), i.fees) },
      { label: inclusive ? "Total (subtotal − discounts + fees, tax included)" : "Total (subtotal − discounts + fees + tax)", ...row(inclusive ? net : added, i.total) },
    ],
  };
}

function timeline({ invoice: i, findings, allFindings = findings, decisions = {}, reasons = {}, cases }: BundleInput): string[][] {
  const rows: string[][] = [[i.date, "Invoice dated"], [i.dueDate, "Payment due"]];
  for (const [k, e] of Object.entries(i.edits ?? {})) rows.push([e.at, `Figure corrected by hand (${k.startsWith("line:") ? "a line" : k}): ${e.from} → ${e.to}`]);
  for (const f of allFindings) { const d = decisions[f.id]; if (d && d !== "open") rows.push(["", `Finding “${f.title}” marked ${d}${reasons[f.id] ? `: ${reasons[f.id]}` : ""}`]); }
  for (const c of cases) {
    rows.push([c.createdAt, `Case opened: ${c.title} (${c.amount} ${c.currency})`]);
    for (const e of c.events ?? []) rows.push([e.date ?? dayOf(e.at), `${c.title}: ${e.text}${e.amount ? ` (${e.amount} ${c.currency})` : ""}${e.reference ? `, ref ${e.reference}` : ""}`]);
    if (c.followUpDate) rows.push([c.followUpDate, `${c.title}: follow-up date`]);
  }
  return rows.sort((a, b) => (a[0] || "9999").localeCompare(b[0] || "9999")).map(([d, t]) => [d || "date not recorded", t]);
}

export interface BundleOptions { /** Mask names, numbers and addresses in every cell. Needs `state`. */ redact?: boolean; state?: AppState; /** Pointers to the source of each finding, keyed by finding id. */ sources?: Record<string, string[]> }

export function evidenceBundleHtml(input: BundleInput, now = new Date(), opts: BundleOptions = {}): string {
  const { invoice: i, findings, history, reasons = {}, cases, note = "", signals = [] } = input;
  const w = writer(opts.state, opts.redact);
  const { e, table } = w;
  const check = centCheck(i);
  const m = (v: string) => formatMoney(v, i.currency);
  const prior = history.filter((o) => o.id !== i.id && o.vendorId === i.vendorId && o.currency === i.currency && !o.isCredit && o.date <= i.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
  const edits = Object.entries(i.edits ?? {}).map(([k, ed]) => [k.replace(/^line:(.+):/, (_, id) => `${i.lineItems.find((l) => l.id === id)?.description ?? "line"}: `), ed.from, ed.to, ed.at]);
  const caseRows = cases.flatMap((c) => [...(c.notes ? [[c.createdAt, c.title, c.notes]] : []), ...(c.events ?? []).filter((ev) => ev.kind !== "status").map((ev) => [ev.date ?? dayOf(ev.at), c.title, `${ev.text}${ev.amount ? ` (${m(ev.amount)})` : ""}${ev.reference ? `, ref ${ev.reference}` : ""}`])]);
  const bounds = disputeBounds({ invoice: i, findings, decisions: input.decisions, interval: input.interval });
  const byFinding = new Map(findings.map((f) => [f.id, f]));
  const where = (x: (typeof bounds.items)[number]) => x.lines.map((l) => { const read = l.spans.map((p) => `${p.field} “${p.text}” at ${p.page ? `page ${p.page}, ` : ""}${p.start}–${p.end}`).join("; "); return `line ${l.line}${read ? `: ${read}` : ""}`; }).join(" · ") || "whole bill";
  const range = `<p>Floor: <strong>${e(formatMoney(boundText(bounds.floorMinor, i.currency), i.currency))}</strong> (confirmed by me, or proven by the bill's own figures). Upper: <strong>${e(formatMoney(boundText(bounds.upperMinor, i.currency), i.currency))}</strong> (everything still open)${bounds.bounded ? "" : ", not a firm ceiling because a figure is in doubt"}.</p>`
    + table(["Finding", "Rule", "Amount", "In floor", "Where on the bill", "SHA-256"], bounds.items.map((x) => [byFinding.get(x.findingId)?.title ?? x.rule, x.rule, formatMoney(boundText(x.amountMinor, i.currency), i.currency), x.inFloor ? "yes" : "no", where(x), x.sha256]), { numeric: [2] })
    + (bounds.sourceSha256 ? `<p class="s">Source file SHA-256: ${e(bounds.sourceSha256)}</p>` : "");
  const amounts: [string, string][] = [["Invoice total", m(i.total)], ...(i.paidAmount ? [["Already paid", m(i.paidAmount)], ["Held", m(balanceDue(i))]] as [string, string][] : []),
    ...(i.fx ? [[`Total in ${i.fx.to} (rate ${i.fx.rate} pinned ${i.fx.date})`, formatMoney(converted(i.total, i.fx), i.fx.to)]] as [string, string][] : [])];
  const flagged = findings.map((f, n) => `<h3>${n + 1}. ${e(f.title)}</h3><p>${e(f.explanation)}</p>${table(["Expected", "Billed", "Difference", "At stake"], [[f.expected, f.actual, f.difference, m(f.amountAtRisk)]], { numeric: [0, 1, 2, 3] })}<ul>${filled(f.evidence).map((x) => `<li>${e(x)}</li>`).join("")}</ul>${(opts.sources?.[f.id] ?? []).length ? `<p class="src">Where to check it: ${(opts.sources![f.id]).map(e).join(" · ")}</p>` : ""}<p class="s">${e(f.confidence)} confidence: ${e(f.confidenceReason)} ${e(f.uncertainty)}</p>${reasons[f.id] ? `<p>My note: ${e(reasons[f.id])}</p>` : ""}`).join("") || "<p>No open findings.</p>";
  const sections: ExhibitSection[] = [
    { title: "Billed lines", body: table(["Line", "Qty", "Unit price", "Total"], i.lineItems.map((l) => [l.description, l.quantity, l.unitPrice, l.total]), { numeric: [1, 2, 3] }) },
    { title: "Sums checked to the cent", body: table(["What", "Recomputed", "On the bill", "Difference"], [...check.lines.map((l) => [`${l.description} (qty × price)`, l.computed, l.stated, l.difference]), ...check.totals.map((t) => [t.label, t.computed, t.stated, t.difference])], { numeric: [1, 2, 3] }) },
    { title: `Flagged items (${findings.length})`, body: flagged },
    ...(bounds.items.length || !bounds.bounded || bounds.upperMinor !== "0" ? [{ title: "Dispute range", body: range }] : []),
    ...(signals.length ? [{ title: "Across several bills", body: table(["What", "Detail", "Added up"], signals.map((s) => [s.headline, s.detail, s.extra === "0.00" ? "—" : formatMoney(s.extra, s.currency)]), { numeric: [2] }) }] : []),
    { title: "Timeline", body: table(["Date", "What happened"], timeline(input)) },
    { title: "Earlier bills from this vendor", body: prior.length ? table(["Date", "Number", "Total", "Lines (unit price)"], prior.map((o) => [o.date, o.number, m(o.total), o.lineItems.slice(0, 8).map((l) => `${l.description}: ${l.unitPrice}`).join("; ")]), { numeric: [2] }) : "<p>None on record.</p>" },
    ...(caseRows.length ? [{ title: "Contact history and notes", body: table(["Date", "Case", "What happened"], caseRows) }] : []),
    ...(note.trim() ? [{ title: "Note", body: `<p>${e(note.trim())}</p>` }] : []),
    ...(edits.length ? [{ title: "Figures I corrected by hand", body: table(["Field", "As read", "Corrected to", "On"], edits) }] : []),
  ];
  return exhibitHtml({
    title: i.number.trim() ? `Evidence summary: invoice ${i.number}` : "Evidence summary", subtitle: `${i.vendorName} · dated ${i.date}`, now, w, redacted: w.redacted, sections,
    totals: [{ label: "Invoice total", currency: i.currency, amount: i.total }, ...findings.filter((f) => !D(f.amountAtRisk).isZero()).map((f) => ({ label: "Flagged (can overlap)", currency: i.currency, amount: f.amountAtRisk }))],
    lead: table(["Amounts", ""], [...amounts, ["Sum of the amounts flagged below (they can overlap)", m(findings.reduce((a, f) => a.plus(D(f.amountAtRisk)), D(0)).toFixed(2))]], { numeric: [1] }),
    note: "Findings come from automated checks and are not confirmed errors unless I say so.",
  });
}
