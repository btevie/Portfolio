"use client";
import { useEffect, useState } from "react";
import { D, formatMoney } from "@/lib/audit/money";
import { residualOf } from "@/lib/audit/verified";
import { useAudited } from "@/lib/data/hooks";
import { cn } from "@/lib/cn";
import { relatedLines } from "@/lib/dispute-kit";
import { compareBaselines } from "@/lib/proof-compare";
import { auditFingerprint, mathDeltas, outlierStats } from "@/lib/quant/telemetry";
import type { AuditFinding, Invoice } from "@/lib/types";

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="num text-sm font-semibold break-words">{value}</dd></div>
);
const Grid = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section><h3 className="mb-2 text-sm font-semibold">{title}</h3><dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">{children}</dl></section>
);

export function OutlierTelemetry({ inv }: { inv: Invoice }) {
  const { state } = useAudited();
  const { n, stats } = outlierStats(inv, state.invoices);
  const m = (v: number) => formatMoney(v.toFixed(2), inv.currency);
  return (
    <Grid title="Robust outlier statistics (invoice total)">
      <Stat label="Earlier bills (n)" value={String(n)} />
      {stats ? <>
        <Stat label="Median" value={m(stats.median)} />
        <Stat label="MAD" value={m(stats.mad)} />
        <Stat label={`Robust z (${stats.method === "mad" ? "MAD" : stats.method === "meanad" ? "mean deviation" : "1% floor"} scale)`} value={stats.z.toFixed(2)} />
        <Stat label="This bill minus median" value={formatMoney(stats.delta.toFixed(2), inv.currency, { signed: true })} />
      </> : <Stat label="Median, MAD, z" value="Needs 3 earlier bills" />}
    </Grid>
  );
}

export function MathTelemetry({ inv }: { inv: Invoice }) {
  const d = mathDeltas(inv);
  const m = (v: string) => formatMoney(v, inv.currency, { signed: true });
  return (
    <Grid title="Math delta (printed minus recalculated)">
      <Stat label="Subtotal vs item lines" value={m(d.subtotal)} />
      <Stat label="Fees vs fee lines" value={m(d.fees)} />
      <Stat label="Total vs its parts" value={m(d.total)} />
      <Stat label="Lines where qty × price differs" value={`${d.linesOff} of ${inv.lineItems.length}`} />
      <Stat label="Repeated lines" value={d.repeatedLines ? `${d.repeatedLines} (${formatMoney(d.repeatedAmount, inv.currency)})` : "0"} />
    </Grid>
  );
}

/** The arithmetic checks: one line when everything adds up, and only the problems when it does not. */
export function BasicChecks({ inv }: { inv: Invoice }) {
  const d = mathDeltas(inv), sums = residualOf(inv); // the same rules that verify a bill: tax-inclusive prices, fees stated only in the summary and retention are not errors
  const off = (label: string, v: string) => (D(v).isZero() ? null : `${label} off by ${formatMoney(v, inv.currency, { signed: true })}`);
  const problems = [
    off("Item lines against the subtotal:", d.subtotal),
    D(d.fees).lt(0) ? off("Fee lines against the fees:", d.fees) : null,
    sums ? off("The total against its parts:", sums.difference) : null,
    d.linesOff ? `Quantity × price differs on ${d.linesOff} of ${inv.lineItems.length} lines` : null,
    d.repeatedLines ? `${d.repeatedLines} repeated line${d.repeatedLines === 1 ? "" : "s"} (${formatMoney(d.repeatedAmount, inv.currency)})` : null,
  ].filter((p): p is string => p !== null);
  return problems.length ? <ul className="space-y-1 text-sm text-warn">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
    : <p className="text-sm text-ok">The sums on this bill add up, with no repeated lines.</p>;
}
export function Fingerprint({ inv }: { inv: Invoice }) {
  const { audits } = useAudited();
  const findings = audits[inv.id]?.findings;
  const [hash, setHash] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    auditFingerprint(inv, findings ?? []).then((h) => { if (live) setHash(h); }, () => { if (live) setHash(null); });
    return () => { live = false; };
  }, [inv, findings]);
  return (
    <section><h3 className="mb-1 text-sm font-semibold">Audit fingerprint (SHA-256)</h3>
      <p className="num font-mono text-xs break-all" data-testid="audit-fingerprint">{hash === undefined ? "Computing…" : hash ?? "Unavailable: needs https or localhost"}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hash ? "Computed on this device from the bill and its findings. It changes if either changes. It is not a signature." : ""}</p>
    </section>
  );
}

export function RuleTelemetry({ inv }: { inv: Invoice }) {
  const { audits } = useAudited();
  const audit = audits[inv.id];
  if (!audit) return null;
  const hits = new Map<string, number>();
  for (const f of audit.findings) hits.set(f.ruleId, (hits.get(f.ruleId) ?? 0) + 1);
  return (
    <Grid title="Findings by rule">
      <Stat label="Core rules run" value={String(audit.rulesRun.length)} />
      <Stat label="Findings" value={String(audit.findings.length)} />
      {[...hits].map(([id, n]) => <Stat key={id} label={id} value={String(n)} />)}
    </Grid>
  );
}

type Pick3 = "contract" | "prior" | "median";

/** Pick a yardstick for the flagged line and see billed, baseline and delta side by side. All exact arithmetic on your own records. */
function BaselineCompare({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  const { state } = useAudited();
  const [pick, setPick] = useState<Pick3>("prior");
  const line = relatedLines(inv, f)[0];
  if (!line) return null;
  const opts = compareBaselines(inv, line, state.invoices, state.contractRates);
  const o = opts.find((x) => x.kind === pick) ?? opts[0];
  if (!o) return null;
  return (
    <div data-testid="baseline-compare">
      <p className="eyebrow">Compare this line with</p>
      <div role="radiogroup" aria-label="Baseline" className="mt-1.5 flex flex-wrap gap-2">
        {opts.map((x) => <button key={x.kind} type="button" role="radio" aria-checked={pick === x.kind} onClick={() => setPick(x.kind)} className={cn("inline-flex min-h-9 cursor-pointer items-center rounded-full px-3 text-xs font-medium", pick === x.kind ? "bg-primary text-primary-foreground" : "bg-muted", x.unitPrice === null && "opacity-60")}>{x.label}</button>)}
      </div>
      {o.unitPrice === null ? <p className="mt-2 text-xs text-muted-foreground">{o.source}</p> : (
        <dl className="num mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">Billed</dt><dd>{formatMoney(line.unitPrice, inv.currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{o.label}</dt><dd>{formatMoney(o.unitPrice, inv.currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Delta</dt><dd>{o.delta}{o.pct !== null ? ` (${o.pct}%)` : ""}</dd></div>
          <div><dt className="text-xs text-muted-foreground">On this line ({line.quantity})</dt><dd>{o.onLine}</dd></div>
          <p className="col-span-full text-xs text-muted-foreground">{o.source}</p>
        </dl>
      )}
    </div>
  );
}

export function FindingTelemetry({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-3" data-testid="finding-telemetry">
      <Grid title="Rule telemetry">
        <Stat label="Rule" value={f.ruleId} />
        <Stat label="Confidence" value={f.confidence} />
        <Stat label="Severity" value={f.severity} />
        <Stat label="At stake" value={formatMoney(f.amountAtRisk, inv.currency)} />
      </Grid>
      <BaselineCompare f={f} inv={inv} />
      <OutlierTelemetry inv={inv} />
      <MathTelemetry inv={inv} />
      <Fingerprint inv={inv} />
    </div>
  );
}
