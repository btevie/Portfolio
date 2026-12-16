"use client";
import { senderName } from "@/lib/sender";
import { useState } from "react";
import { Disclosure, fieldClass, Pill } from "@/components/ui";
import { D, formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { invoiceExposure, isOpen } from "@/lib/data/selectors";
import { findingBasis, findingGuide } from "@/lib/evidence";
import { billCategory, CATEGORY_LABEL } from "@/lib/parity/bills";
import { findingContext, type PlayContext } from "@/lib/parity/playbooks";
import { buildProof, shareSummary, type MathCheck } from "@/lib/parity/proof";
import { lineRates, runScenario, SOURCE_LABEL, type RateSource } from "@/lib/parity/rate-sim";
import { caseFigures } from "@/lib/recovery";
import type { AuditFinding, Invoice } from "@/lib/types";
import { CopyButton, PlaybookView } from "./playbook-view";

export function BillLab({ inv }: { inv: Invoice }) {
  const { state, audits } = useAudited();
  const findings = audits[inv.id]?.findings ?? [];
  const open = findings.filter((f) => !f.informational && isOpen(state, f, audits));
  const category = billCategory(inv, state.vendors.find((v) => v.id === inv.vendorId));
  return (
    <div className="mb-4 space-y-3">
      <Disclosure title="Compare rates and usage" subtitle="What-if: earlier, agreed or tariff prices. Nothing is saved"><Simulator inv={inv} /></Disclosure>
      <Disclosure title="Forensic X-ray: proof breakdown" subtitle="Every sum recomputed, plus a summary safe to share"><XRay inv={inv} findings={findings} open={open} /></Disclosure>
      <Disclosure title="Letters, scripts and cancellation" subtitle={`${CATEGORY_LABEL[category]} · ${open.length ? `${open.length} open finding${open.length === 1 ? "" : "s"}` : "no open findings"}`}><Scripts inv={inv} open={open} /></Disclosure>
    </div>
  );
}

function Simulator({ inv }: { inv: Invoice }) {
  const { state } = useAudited();
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  const rates = lineRates(inv, state.invoices, state.contractRates, vendor);
  // Start on the most useful comparison that exists (the previous bill first), so the scenario is not just the bill against itself.
  const [source, setSource] = useState<RateSource>(() => (["previous", "typical", "contract", "tariff"] as const).find((s) => Object.values(rates).some((x) => x[s] !== undefined)) ?? "billed");
  const [usagePct, setUsage] = useState("");
  const [custom, setCustom] = useState<Record<string, string>>({});
  const r = runScenario(inv, rates, vendor, { source, usagePct, custom });
  const sources = (Object.keys(SOURCE_LABEL) as RateSource[]).filter((s) => s === "billed" || Object.values(rates).some((x) => x[s] !== undefined));
  const diff = D(r.difference);
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="font-medium">Compare against<select className={`${fieldClass} mt-1`} value={source} onChange={(e) => setSource(e.target.value as RateSource)}>{sources.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select></label>
        <label className="font-medium">Usage change (%)<input className={`${fieldClass} mt-1`} inputMode="text" placeholder="0" value={usagePct} onChange={(e) => setUsage(e.target.value)} /></label>
      </div>
      {sources.length === 1 && <p className="text-muted-foreground">No earlier, agreed or tariff price to compare yet. You can type a price per line.</p>}
      <ul className="divide-y divide-line">
        {inv.lineItems.slice(0, 40).map((l) => (
          <li key={l.id} className="grid grid-cols-[1fr_7rem] items-center gap-2 py-2">
            <span className="min-w-0"><span className="block break-words font-medium">{l.description}</span><span className="num block text-xs text-muted-foreground">Billed {l.quantity} × {l.unitPrice}{source !== "billed" ? `; ${SOURCE_LABEL[source].toLowerCase()}: ${rates[l.id]?.[source] ?? "no figure"}` : ""}</span></span>
            <input aria-label={`Trial price for ${l.description}`} inputMode="decimal" placeholder="Price" className={fieldClass} value={custom[l.id] ?? ""} onChange={(e) => setCustom({ ...custom, [l.id]: e.target.value })} />
          </li>
        ))}
      </ul>
      {inv.lineItems.length > 40 && <p className="text-xs text-muted-foreground">Typed prices are offered for the first 40 lines. The comparison covers every line.</p>}
      {r.error ? <p role="alert" className="text-bad">{r.error}</p> : (
        <p role="status" className="num rounded-xl bg-muted/60 px-3 py-3">Billed <strong>{formatMoney(inv.total, inv.currency)}</strong>, scenario <strong>{formatMoney(r.invoice.total, inv.currency)}</strong>{diff.isZero() ? ". No difference." : diff.gt(0) ? `. The bill is ${formatMoney(diff.toFixed(2), inv.currency)} more than the scenario.` : `. The scenario costs ${formatMoney(diff.abs().toFixed(2), inv.currency)} more.`}</p>
      )}
      <p className="text-xs text-muted-foreground">An estimate from your assumptions, not proof of an overcharge.</p>
    </div>
  );
}

const Check = ({ c, currency }: { c: MathCheck; currency: string }) => (
  <p className="num text-xs">{c.formula} = <strong>{formatMoney(c.expected, currency)}</strong>; printed <strong>{formatMoney(c.stated, currency)}</strong> <Pill tone={c.ok ? "ok" : "bad"}>{c.ok ? "Matches" : `Off by ${formatMoney(c.difference, currency, { signed: true })}`}</Pill></p>
);

function XRay({ inv, findings, open }: { inv: Invoice; findings: AuditFinding[]; open: AuditFinding[] }) {
  const { state } = useAudited();
  const proof = buildProof(inv, open);
  const recovered = state.recovery.filter((r) => r.invoiceId === inv.id && r.currency === inv.currency).reduce((a, r) => a.plus(caseFigures(r).resolved), D(0));
  const summary = shareSummary({
    category: billCategory(inv, state.vendors.find((v) => v.id === inv.vendorId)), currency: inv.currency, total: inv.total,
    questioned: invoiceExposure(open, inv.total).toFixed(2), recovered: recovered.toFixed(2), proof, ruleNames: open.map((f) => findingGuide(f, inv).ruleName),
  });
  const detail = (f: AuditFinding) => (
    <div key={f.id} className="rounded-lg border border-warn-line bg-warn-bg/50 p-3 text-xs">
      <p className="font-semibold">{f.title} <Pill>{findingBasis(f).label}</Pill></p>
      <p className="num">Expected {f.expected}; billed {f.actual}; difference {f.difference}</p>
      <ul className="list-disc pl-4">{f.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
    </div>
  );
  return (
    <div className="space-y-3 text-sm">
      <p className="font-medium">{proof.checked - proof.failed} of {proof.checked} sums reproduce. {findings.length === 0 ? "No findings." : `${open.length} open finding${open.length === 1 ? "" : "s"}.`}</p>
      <ol className="divide-y divide-line">
        {proof.lines.slice(0, 100).map((l) => <li key={l.id} className="space-y-1 py-2"><p className="break-words font-medium">{l.line}. {l.description}</p><Check c={l.check} currency={inv.currency} />{l.findings.map(detail)}</li>)}
      </ol>
      {proof.lines.length > 100 && <p className="text-xs text-muted-foreground">First 100 lines shown. The totals below use every line.</p>}
      <h4 className="eyebrow">Totals</h4>
      {proof.totals.map((c) => <div key={c.label}><p className="font-medium">{c.label}</p><Check c={c} currency={inv.currency} /></div>)}
      {proof.other.length > 0 && <><h4 className="eyebrow">Findings about the whole bill</h4>{proof.other.map(detail)}</>}
      <h4 className="eyebrow">Shareable summary</h4>
      {summary ? <>
        <pre data-testid="share-summary" className="whitespace-pre-wrap rounded-lg bg-muted/60 p-3 text-xs">{summary}</pre>
        <CopyButton text={summary} label="Copy summary" />
      </> : <p className="text-muted-foreground">Sharing is switched off for medical bills, so health information stays private.</p>}
    </div>
  );
}

function Scripts({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const { state } = useAudited();
  const [pick, setPick] = useState("");
  const category = billCategory(inv, state.vendors.find((v) => v.id === inv.vendorId));
  const f = open.find((x) => x.id === pick) ?? open[0];
  const context: PlayContext = f ? findingContext(inv, f, category, senderName(state.user))
    : { kind: "review", category, vendorName: inv.vendorName, sender: senderName(state.user), invoiceNumber: inv.number, currency: inv.currency, detail: `I am reviewing what I pay: ${formatMoney(inv.total, inv.currency)} on this bill.` };
  return (
    <div className="space-y-3">
      {open.length > 1 && <label className="block text-sm font-medium">About<select className={`${fieldClass} mt-1`} value={f?.id} onChange={(e) => setPick(e.target.value)}>{open.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>}
      <PlaybookView key={f?.id ?? "none"} context={context} />
    </div>
  );
}
