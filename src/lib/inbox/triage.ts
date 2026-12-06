/** The inbox watcher's pipeline: read one file, audit it against history, and sort the result into a triage bucket. No file system here. */
import { auditAll, isOpen } from "../data/selectors";
import { dedupedAmountAtRisk } from "../audit/engine";
import { extractInvoice } from "../extraction";
import { buildInvoice } from "../extraction/build";
import { applyVendorMemory } from "../extraction/vendor-memory";
import { applyVendorRules } from "../vendor-rules";
import type { AppState } from "../types";

export const WATCHED = /\.(pdf|eml|csv)$/i;
export type Bucket = "dispute" | "review" | "confirm" | "clear" | "failed";
export interface TriageItem {
  file: string; bucket: Bucket; vendor?: string; number?: string; date?: string; currency?: string; total?: string; atRisk?: string;
  findings: { title: string; classification: string; amountAtRisk: string }[];
  /** Fields the reader was unsure of, read notes, line flags from saved rules, or why the file failed. */
  notes: string[];
}

export async function triageFile(name: string, bytes: Uint8Array, state: AppState): Promise<{ item: TriageItem; state: AppState }> {
  try {
    const data = bytes.slice().buffer as ArrayBuffer;
    const csv = /\.csv$/i.test(name);
    const read = applyVendorMemory(await extractInvoice({ kind: "file", name, type: "", size: bytes.byteLength, data, ...(csv ? { text: new TextDecoder().decode(bytes) } : {}) }, { defaultCurrency: state.settings.currency }), state);
    const built = buildInvoice(read, state);
    const invoice = applyVendorRules(built.invoice, state.vendorRules);
    const next: AppState = { ...state, vendors: built.newVendor ? [...state.vendors, built.newVendor] : state.vendors, invoices: [...state.invoices, invoice] };
    const audits = auditAll(next);
    const findings = (audits[invoice.id]?.findings ?? []).filter((f) => !f.informational && isOpen(next, f, audits));
    const flagged = invoice.lineItems.filter((l) => l.action && l.action !== "pay");
    const unsure = read.lowConfidence.length > 0 || !!invoice.medical;
    const bucket: Bucket = unsure ? "confirm" : findings.some((f) => f.classification === "LIKELY_ERROR") ? "dispute" : findings.length || flagged.length ? "review" : "clear";
    return {
      // An unconfirmed read is reported but not added to history, so it cannot skew later comparisons.
      state: unsure ? state : next,
      item: {
        file: name, bucket, vendor: invoice.vendorName, number: invoice.number, date: invoice.date, currency: invoice.currency, total: invoice.total,
        atRisk: dedupedAmountAtRisk(findings, [invoice]),
        findings: findings.map((f) => ({ title: f.title, classification: f.classification, amountAtRisk: f.amountAtRisk })),
        notes: [...(read.lowConfidence.length ? [`Confirm: ${read.lowConfidence.join(", ")}`] : []), ...(invoice.medical ? ["Looks medical: check it yourself"] : []), ...(read.isCredit ? ["Credit note"] : []), ...flagged.map((l) => `Your rule marks "${l.description}" as ${l.action}`), ...(read.notes ?? [])],
      },
    };
  } catch (e) {
    return { state, item: { file: name, bucket: "failed", findings: [], notes: [e instanceof Error ? e.message : "Could not read this file"] } };
  }
}

const TITLES: [Bucket, string][] = [["dispute", "Hold and dispute"], ["review", "Check before paying"], ["confirm", "Confirm the reading"], ["failed", "Could not be read"], ["clear", "Nothing found"]];
/** Text from documents is untrusted: it must not add Markdown structure, links or HTML to the report. */
const md = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/[\\`*_[\]<>#|!]/g, "\\$&").slice(0, 300);

export function reportMarkdown(items: TriageItem[], at: string): string {
  const out = [`# Overbill inbox triage`, ``, `Generated ${at}. ${items.length} file(s). Findings are possible problems, not confirmed errors.`];
  for (const [bucket, title] of TITLES) {
    const mine = items.filter((i) => i.bucket === bucket);
    if (!mine.length) continue;
    out.push("", `## ${title} (${mine.length})`);
    for (const i of mine) {
      out.push(`- ${md(i.file)}${i.vendor ? `: ${md(i.vendor)} ${md(i.number ?? "")}, ${i.currency} ${i.total}` : ""}${i.atRisk && i.atRisk !== "0.00" ? ` (possibly ${i.currency} ${i.atRisk} over)` : ""}`);
      for (const f of i.findings) out.push(`  - ${md(f.title)}`);
      for (const n of i.notes) out.push(`  - ${md(n)}`);
    }
  }
  return out.join("\n") + "\n";
}
