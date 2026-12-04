/** One printable summary for every open finding on a bill: lines, maths, earlier prices, and the person's own notes. */
import { D, formatMoney } from "./audit/money";
import { balanceDue, converted } from "./bill-ops";
import type { AuditFinding, Invoice, RecoveryRecord } from "./types";

export interface BundleInput {
  invoice: Invoice;
  findings: AuditFinding[];
  history: Invoice[];
  reasons?: Record<string, string>;
  cases: RecoveryRecord[];
  note?: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function evidenceBundleHtml({ invoice: i, findings, history, reasons = {}, cases, note = "" }: BundleInput, now = new Date()): string {
  const m = (v: string) => formatMoney(v, i.currency);
  const table = (head: string[], rows: string[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const prior = history.filter((o) => o.id !== i.id && o.vendorId === i.vendorId && o.currency === i.currency && !o.isCredit && o.date <= i.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
  const edits = Object.entries(i.edits ?? {}).map(([k, e]) => [k.replace(/^line:(.+):/, (_, id) => `${i.lineItems.find((l) => l.id === id)?.description ?? "line"}: `), e.from, e.to, e.at]);
  const caseRows = cases.flatMap((c) => [...(c.notes ? [[c.createdAt, c.title, c.notes]] : []), ...(c.events ?? []).filter((e) => e.kind !== "status").map((e) => [e.date ?? e.at.slice(0, 10), c.title, `${e.text}${e.amount ? ` (${m(e.amount)})` : ""}${e.reference ? `, ref ${e.reference}` : ""}`])]);
  const amounts: [string, string][] = [["Invoice total", m(i.total)], ...(i.paidAmount ? [["Already paid", m(i.paidAmount)], ["Held", m(balanceDue(i))]] as [string, string][] : []),
    ...(i.fx ? [[`Total in ${i.fx.to} (rate ${i.fx.rate} pinned ${i.fx.date})`, formatMoney(converted(i.total, i.fx), i.fx.to)]] as [string, string][] : [])];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Evidence: invoice ${esc(i.number)}</title>
<style>*{box-sizing:border-box}body{font:14px/1.55 system-ui,sans-serif;color:#0b1220;background:#fff;margin:0 auto;padding:32px;max-width:780px}h1{font-size:22px;margin:0}h2{font-size:15px;margin:26px 0 8px;border-bottom:1px solid #e2e8f0;padding-bottom:4px}h3{font-size:14px;margin:16px 0 4px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top;overflow-wrap:anywhere}p{white-space:pre-wrap}.s{color:#475569}</style></head><body>
<h1>Evidence summary: invoice ${esc(i.number)}</h1><p class="s">${esc(i.vendorName)} · dated ${esc(i.date)} · prepared ${esc(now.toISOString().slice(0, 10))}. Print this page to save it as a PDF.</p>
${table(["Amounts", ""], [...amounts, ["Sum of the amounts flagged below (they can overlap)", m(findings.reduce((a, f) => a.plus(D(f.amountAtRisk)), D(0)).toFixed(2))]])}
<h2>Billed lines</h2>${table(["Line", "Qty", "Unit price", "Total"], i.lineItems.map((l) => [l.description, l.quantity, l.unitPrice, l.total]))}
<h2>Flagged items (${findings.length})</h2>${findings.map((f, n) => `<h3>${n + 1}. ${esc(f.title)}</h3><p>${esc(f.explanation)}</p>${table(["Expected", "Billed", "Difference", "At stake"], [[f.expected, f.actual, f.difference, m(f.amountAtRisk)]])}<ul>${f.evidence.map((e) => `<li>${esc(e)}</li>`).join("")}</ul><p class="s">${esc(f.confidence)} confidence. ${esc(f.uncertainty)}</p>${reasons[f.id] ? `<p>My note: ${esc(reasons[f.id])}</p>` : ""}`).join("") || "<p>No open findings.</p>"}
<h2>Earlier bills from this vendor</h2>${prior.length ? table(["Date", "Number", "Total", "Lines (unit price)"], prior.map((o) => [o.date, o.number, m(o.total), o.lineItems.slice(0, 8).map((l) => `${l.description}: ${l.unitPrice}`).join("; ")])) : "<p>None on record.</p>"}
${caseRows.length ? `<h2>Contact history and notes</h2>${table(["Date", "Case", "What happened"], caseRows)}` : ""}${note.trim() ? `<h2>Note</h2><p>${esc(note.trim())}</p>` : ""}${edits.length ? `<h2>Figures I corrected by hand</h2>${table(["Field", "As read", "Corrected to", "On"], edits)}` : ""}
<p class="s">Findings come from automated checks and are not confirmed errors unless I say so. Overbill sends nothing.</p></body></html>`;
}
