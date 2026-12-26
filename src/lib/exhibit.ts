import { humanDates } from "./format";
import { hash53 } from "./audit/fast-path";
import { exactTotals, footerText, type TotalInput } from "./dossier-footer";
import { matcher, maskText, privateTerms } from "./redact";
import type { AppState } from "./types";
import { todayISO } from "./calendar-date";

/**
 * One self-contained exhibit layout for everything that is handed to someone else (evidence summary, dispute pack, year-end pack):
 * a cover, a contents list, lettered exhibits that never split a table row across a page, and a footer with a fingerprint of the text
 * so a later copy can be compared with this one. Optional redaction masks names, numbers and addresses in every cell before it is written.
 */
const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export interface Writer {
  /** Escaped, and masked when redaction is on. */
  e: (s: string) => string;
  table: (head: string[], rows: string[][], opts?: { numeric?: number[] }) => string;
  redacted: boolean;
}

export function writer(state?: AppState, redact = false, terms?: string[]): Writer {
  // A server has no app state: it is handed only the words to mask.
  const hidden = redact ? (terms ?? (state ? privateTerms(state) : null)) : null;
  const res = hidden ? matcher(hidden) : null;
  const e = (s: string) => humanDates(res ? maskText(s, res) : s).replace(/[&<>"']/g, (c) => ESC[c]!);
  const table: Writer["table"] = (head, rows, opts) => {
    const num = new Set(opts?.numeric ?? []);
    const cell = (tag: string, c: string, i: number) => `<${tag}${num.has(i) ? ' class="n"' : ""}>${e(c)}</${tag}>`;
    return `<table><thead><tr>${head.map((h, i) => cell("th", h, i)).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => cell("td", c, i)).join("")}</tr>`).join("")}</tbody></table>`;
  };
  return { e, table, redacted: Boolean(res) };
}

export interface ExhibitSection { title: string; /** Trusted HTML built with the writer. */ body: string }
export interface ExhibitInput {
  title: string; subtitle: string; /** Trusted HTML shown on the cover. */ lead?: string;
  sections: ExhibitSection[]; note: string; redacted: boolean; now: Date; w: Writer;
  /** Content-Security-Policy; the default allows no script. */ csp?: string; extraHead?: string; extraBody?: string;
  /** Amounts to restate, to the exact cent and per currency, in the footer. */ totals?: TotalInput[];
}

const CSS = `*{box-sizing:border-box}:root{color-scheme:light only}body{font:14px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:#0b1220;background:#fff;margin:0 auto;padding:32px;max-width:780px}
h1{font-size:24px;margin:0}h2{font-size:15px;margin:0 0 8px;border-bottom:2px solid #0b1220;padding-bottom:4px}h2 span{color:#475569;font-weight:600;margin-right:6px}h3{font-size:14px;margin:16px 0 4px}
.cover{border:1px solid #cbd5e1;border-radius:12px;padding:20px;margin-bottom:22px}.lead{margin-top:12px}.toc{margin:12px 0 0;padding:0;list-style:none;columns:2;font-size:13px}.toc li{padding:1px 0}.toc b{display:inline-block;width:1.6em}
section.ex{margin:0 0 26px}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top;overflow-wrap:anywhere}tr{break-inside:avoid}thead{display:table-header-group}th.n,td.n{text-align:right}
p{white-space:pre-wrap;margin:6px 0}ul{margin:4px 0;padding-left:20px}.s{color:#475569}.fp{margin-top:28px;border-top:1px solid #cbd5e1;padding-top:8px;color:#64748b;font-size:12px}pre{white-space:pre-wrap;font:inherit;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin:0}
.src{color:#0f766e;font-size:12px}.sum{margin:12px 0 0;padding:10px 12px;border-left:4px solid #0b1220;background:#f8fafc;font-weight:600}.prov{margin:8px 0 0;font-size:12px;color:#475569;overflow-wrap:anywhere}.prov code{font:12px ui-monospace,Menlo,Consolas,monospace}
@media print{html,body{background:#fff!important;color:#000!important}body{padding:0;font-size:11pt;print-color-adjust:exact;-webkit-print-color-adjust:exact}section.ex.pb{break-before:page}h2{break-after:avoid}.cover{break-inside:avoid}table{font-variant-numeric:tabular-nums}th.n,td.n{white-space:nowrap}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:inherit;text-decoration:none}@page{margin:14mm}}`;

const letter = (i: number) => String.fromCharCode(65 + (i % 26)).repeat(Math.floor(i / 26) + 1);

export function exhibitHtml(o: ExhibitInput): string {
  const { e } = o.w;
  const sections = o.sections.map((s, i) => `<section class="ex${i > 0 && s.body.length > 1500 ? " pb" : ""}" id="ex-${letter(i)}"><h2><span>Exhibit ${letter(i)}</span>${e(s.title)}</h2>${s.body}</section>`).join("");
  const fp = hash53(sections.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
  const date = todayISO(o.now);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${o.csp ?? "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(o.title)}</title><style>${CSS}</style>${o.extraHead ?? ""}</head><body>
${o.extraBody ?? ""}<div class="cover"><h1>${e(o.title)}</h1><p class="s">${e(o.subtitle)} · prepared ${date}${o.redacted ? " · names and numbers hidden" : ""}. Print this page to save it as a PDF.</p>${o.lead ?? ""}<ol class="toc" style="list-style:none">${o.sections.map((s, i) => `<li><b>${letter(i)}</b>${e(s.title)}</li>`).join("")}</ol></div>
${sections}<p class="s">${e(o.note)}</p><p class="fp">${o.redacted ? "Redacted copy" : "Full copy"} · text fingerprint ${fp} · ${o.sections.length} exhibits · Overbill sends nothing; this file is yours to share.</p><p class="fp">${e(footerText({ redacted: o.redacted, totals: o.totals ? exactTotals(o.totals) : undefined }))}</p></body></html>`;
}
