"use client";
import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { auditFingerprint, mathDeltas, outlierStats } from "@/lib/quant/telemetry";
import { fingerprintTake, mathTake, outlierTake, rulesTake } from "@/lib/quant/takeaways";
import type { AuditFinding, Invoice } from "@/lib/types";
import { Take } from "./take";

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="num text-sm font-semibold break-words">{value}</dd></div>
);
const Grid = ({ title, take, children }: { title: string; take?: string; children: React.ReactNode }) => (
  <section><h3 className="mb-2 text-sm font-semibold">{title}</h3>{take && <Take className="mb-2">{take}</Take>}<dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">{children}</dl></section>
);

export function OutlierTelemetry({ inv }: { inv: Invoice }) {
  const { state } = useAudited();
  const { n, stats } = outlierStats(inv, state.invoices);
  const m = (v: number) => formatMoney(v.toFixed(2), inv.currency);
  return (
    <Grid title="Robust outlier statistics (invoice total)" take={outlierTake(stats ? stats.z : null)}>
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
    <Grid title="Math delta (printed minus recalculated)" take={mathTake([d.subtotal, d.fees, d.total].map(Number), d.linesOff, d.repeatedLines)}>
      <Stat label="Subtotal vs item lines" value={m(d.subtotal)} />
      <Stat label="Fees vs fee lines" value={m(d.fees)} />
      <Stat label="Total vs its parts" value={m(d.total)} />
      <Stat label="Lines where qty × price differs" value={`${d.linesOff} of ${inv.lineItems.length}`} />
      <Stat label="Repeated lines" value={d.repeatedLines ? `${d.repeatedLines} (${formatMoney(d.repeatedAmount, inv.currency)})` : "0"} />
    </Grid>
  );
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
      <Take className="mb-1">{fingerprintTake}</Take>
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
    <Grid title="Findings by rule" take={rulesTake(audit.findings.length)}>
      <Stat label="Core rules run" value={String(audit.rulesRun.length)} />
      <Stat label="Findings" value={String(audit.findings.length)} />
      {[...hits].map(([id, n]) => <Stat key={id} label={id} value={String(n)} />)}
    </Grid>
  );
}

export function FindingTelemetry({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-3" data-testid="finding-telemetry">
      <Grid title="Rule telemetry" take={`${f.severity} severity, ${f.confidence} confidence: ${formatMoney(f.amountAtRisk, inv.currency)} at stake.`}>
        <Stat label="Rule" value={f.ruleId} />
        <Stat label="Confidence" value={f.confidence} />
        <Stat label="Severity" value={f.severity} />
        <Stat label="At stake" value={formatMoney(f.amountAtRisk, inv.currency)} />
      </Grid>
      <OutlierTelemetry inv={inv} />
      <MathTelemetry inv={inv} />
      <Fingerprint inv={inv} />
    </div>
  );
}
