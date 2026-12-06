"use client";
import { useMemo, useState } from "react";
import { configFromSettings } from "@/lib/audit/engine";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { invoiceExposure, today } from "@/lib/data/selectors";
import { downloadBlob } from "@/lib/download";
import { isSimulated } from "@/lib/evidence";
import { centsToString, toCents } from "@/lib/quant/extreme/core";
import { copulaScore, MIN_ROWS, type Feature } from "@/lib/quant/extreme/copula";
import { ASSUMPTIONS, disputeStrategy } from "@/lib/quant/extreme/dispute-game";
import { particleFilter, ukfPredict } from "@/lib/quant/extreme/filters";
import { features, filterSeries, gapsInDays, historyOf } from "@/lib/quant/extreme/inputs";
import { buildNetwork } from "@/lib/quant/extreme/network";
import { buildReceipt, verifyReceipt, type ReceiptCheck } from "@/lib/quant/extreme/proof";
import { redTeam, type AttackResult } from "@/lib/quant/extreme/redteam";
import { findCycle, haarEnergy, spectrum, type Cycle } from "@/lib/quant/extreme/spectral";
import type { AuditFinding, Invoice } from "@/lib/types";
import { cycleTake, filterTake, leakTake, planTake, proofTake, redTeamTake, tailTake } from "@/lib/quant/takeaways";
import { Button } from "@/components/ui";
import { Take } from "./take";

const NAMES: Record<Feature, string> = { unitPrice: "unit price", quantity: "quantity", taxRate: "tax rate", feeRatio: "fee share", discountPct: "discount" };
const pctText = (v: number) => `${Math.round(v * 100)}%`;

function Section({ title, take, note, children }: { title: string; take: string; note?: string; children: React.ReactNode }) {
  return <section className="min-w-0"><h4 className="font-semibold">{title}</h4><Take>{take}</Take>{children}{note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}</section>;
}

export function ForensicTelemetry({ inv, open }: { inv: Invoice; open: AuditFinding[] }) {
  const { state } = useAudited();
  const m = (c: number) => formatMoney(centsToString(c), inv.currency);
  const d = useMemo(() => {
    const real = state.invoices.filter((i) => !i.isCredit && !isSimulated(i));
    const history = historyOf(inv, real);
    const vendor = state.vendors.find((v) => v.id === inv.vendorId);
    const series = filterSeries(inv, history, vendor?.contract?.tariffs);
    const all = [...history, inv];
    const amounts = all.map((i) => toCents(i.total));
    const claimCents = toCents(invoiceExposure(open, inv.total).toFixed(2));
    const strongest = [...open].sort((a, b) => toCents(b.amountAtRisk) - toCents(a.amountAtRisk))[0];
    return {
      real, series, claimCents, count: all.length,
      pf: particleFilter(series.history, series.observed, series.curve, inv.id),
      ukf: ukfPredict(series.history, series.observed, series.curve),
      copula: copulaScore(history.map(features), features(inv)),
      cycles: ([["Totals", findCycle(amounts), "amount"], ["Fees", findCycle(all.map((i) => toCents(i.fees))), "amount"], ["Days between bills", findCycle(gapsInDays(all), { minExtra: 3 }), "days"]] as [string, Cycle | null, "amount" | "days"][]).flatMap(([label, c, unit]) => (c ? [{ label, c, unit }] : [])),
      spec: amounts.length >= 6 ? spectrum(amounts) : null,
      haar: amounts.length >= 6 ? haarEnergy(amounts) : [],
      plan: claimCents > 0 ? disputeStrategy({ claimCents, winProb: ASSUMPTIONS.winProb[strongest?.confidence ?? "low"], paid: inv.paymentStatus === "paid", awaitingStatement: !!inv.medical && !state.medicalBills?.[inv.id]?.statementCheckedOn }) : null,
      leaks: buildNetwork(real, state.medicalBills).leaks.filter((l) => l.invoiceIds.includes(inv.id)).slice(0, 5),
      receipt: buildReceipt(state, inv.id, today()),
    };
  }, [state, inv, open]);
  const [attacks, setAttacks] = useState<{ of: Invoice; rows: AttackResult[] } | null>(null);
  const [check, setCheck] = useState<{ of: typeof state; result: ReceiptCheck } | null>(null);
  const rows = attacks?.of === inv ? attacks.rows : null;
  const peak = Math.max(...(d.pf?.histogram.map((h) => h.share) ?? [0]), 0.001);

  async function onReceipt(f: File | undefined) {
    if (!f) return;
    let result: ReceiptCheck;
    try { result = f.size > 1024 * 1024 ? { ok: false, problems: ["That file is too large for a receipt."] } : verifyReceipt(JSON.parse(await f.text()), state); }
    catch { result = { ok: false, problems: ["That file is not valid JSON."] }; }
    setCheck({ of: state, result });
  }

  return (
    <section aria-label="Forensic telemetry" className="space-y-5 text-sm tabular-nums">
      <div><h3 className="font-heading text-base font-semibold">Forensic telemetry</h3>
        <p className="text-xs text-muted-foreground">Extra signals for investigation. They do not change findings or the amount at stake.</p></div>

      <Section title="Joint tail risk" take={tailTake(d.copula)} note="Gaussian copula on ranks. With few bills treat the figure as indicative.">
        {!d.copula ? <p className="text-muted-foreground">Needs at least {MIN_ROWS} earlier bills from this vendor.</p> : <>
          <p><strong>{d.copula.score} / 100</strong> over {d.copula.sample} earlier bills.{" "}
            {d.copula.jointAnomaly && d.copula.pair ? `Each number looks ordinary, but ${NAMES[d.copula.pair[0]]} together with ${NAMES[d.copula.pair[1]]} does not.` : "No unusual combination found."}</p>
          {d.copula.brokeConstant.length > 0 && <p>Never changed before: {d.copula.brokeConstant.map((f) => NAMES[f]).join(", ")}.</p>}</>}
      </Section>

      <Section title="Particle filter posterior" take={filterTake(d.pf && d.ukf ? d.pf.excessOverP95Cents : null)} note={d.pf ? `${d.pf.particles} seeded particles over ${d.series.basis}.` : undefined}>
        {!d.pf || !d.ukf ? <p className="text-muted-foreground">Needs at least 3 earlier bills.</p> : <>
          <p>Expected {m(d.pf.p50)} (90% range {m(d.pf.p05)} to {m(d.pf.p95)}); billed {m(d.series.observed)}, above {pctText(d.pf.percentile)} of simulations.{d.pf.excessOverP95Cents > 0 && <strong> {m(d.pf.excessOverP95Cents)} over the range.</strong>}</p>
          <p>Unscented Kalman forecast: {m(d.ukf.predictedCents)} ± {m(d.ukf.sdCents)} (z {d.ukf.z.toFixed(1)}).</p>
          <div role="img" aria-label={`Predicted amounts from ${m(d.pf.histogram[0].fromCents)} to ${m(d.pf.histogram[11].toCents)}`} className="mt-2 flex h-16 items-end gap-px">
            {d.pf.histogram.map((h) => <div key={h.fromCents} className={`flex-1 rounded-t-sm ${d.series.observed >= h.fromCents && d.series.observed <= h.toCents ? "bg-foreground" : "bg-primary/60"}`} style={{ height: `${Math.max(2, (h.share / peak) * 100)}%` }} />)}</div></>}
      </Section>

      <Section title="Cycle check" take={cycleTake(d.count, d.cycles.length, d.cycles.some((x) => x.c.hitsLatest))}>
        {d.count < 6 ? <p className="text-muted-foreground">Needs at least 6 bills.</p> : d.cycles.length === 0 ? <p>No repeating pattern beats chance.</p>
          : <ul>{d.cycles.map(({ label, c, unit }) => <li key={label}><strong>{label}: every {c.period} bills runs high</strong> by about {unit === "days" ? `${c.extra} days` : m(c.extra)} (p = {c.pValue.toFixed(3)}){c.hitsLatest ? ", including this one" : ""}.</li>)}</ul>}
        {d.cycles.length > 0 && d.spec?.dominantPeriod && <p className="text-xs text-muted-foreground">Strongest Fourier period {d.spec.dominantPeriod.toFixed(1)} bills, leakage {pctText(d.spec.leakage)}; Haar bill-to-bill energy {pctText(d.haar[0] ?? 0)}.</p>}
      </Section>

      <Section title="Cross-vendor patterns" take={leakTake(d.leaks.length)}>
        {d.leaks.length === 0 ? <p>No fee or tax mismatch on this bill repeats elsewhere.</p>
          : <ul>{d.leaks.map((l) => <li key={l.kind + l.label}>{l.kind === "shared_fee" ? `Fee "${l.label}"` : l.label}: {l.invoiceIds.length} bills, {l.vendors.length} vendor{l.vendors.length === 1 ? "" : "s"}, {formatMoney(centsToString(l.cents), l.currency)} {l.kind === "shared_fee" ? "in total" : "of difference"}.</li>)}</ul>}
      </Section>

      <Section title="Dispute strategy" take={planTake(d.plan ? d.plan.best : null)} note={`A model with fixed assumptions (${ASSUMPTIONS.rounds} rounds of ${ASSUMPTIONS.roundDays} days), not measured odds or legal advice.`}>
        {!d.plan ? <p className="text-muted-foreground">Nothing at stake on this bill.</p> : <>
          <p>{m(d.claimCents)} at stake. {d.plan.best === "none" ? "On these assumptions the effort outweighs the money." : <>Best: <strong>{d.plan.strategies.find((s) => s.id === d.plan!.best)!.label}</strong>.</>}{!!d.plan.escalateAfterDays && d.plan.escalatedNetCents > Math.max(...d.plan.strategies.map((s) => s.netCents)) && ` Better still: dispute now and send a formal notice after day ${d.plan.escalateAfterDays} (about ${m(d.plan.escalatedNetCents)}).`}</p>
          <div className="mt-2 overflow-x-auto"><table className="w-full min-w-72 text-left text-xs"><thead><tr><th className="py-1 font-medium">Strategy</th><th className="text-right font-medium">Expected net</th><th className="text-right font-medium">Settled by day {ASSUMPTIONS.rounds * ASSUMPTIONS.roundDays}</th></tr></thead>
            <tbody>{d.plan.strategies.map((s) => <tr key={s.id} className="border-t border-line"><td className="py-1 pr-2">{s.label}</td><td className="text-right">{m(s.netCents)}</td><td className="text-right">{pctText(s.curve[s.curve.length - 1] ?? 0)}</td></tr>)}</tbody></table></div></>}
      </Section>

      <Section title="Audit proof" take={proofTake(!!d.receipt)} note="SHA-256 over this bill, settings, decisions and claims. It shows changes, not authorship.">
        {d.receipt && <><p className="break-all font-mono text-xs">{d.receipt.receiptHash}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3"><Button onClick={() => downloadBlob(JSON.stringify(d.receipt, null, 2), `overbill-receipt-${inv.id.replace(/[^\w-]/g, "_")}.json`, "application/json")}>Download receipt</Button>
            <label className="flex min-h-11 min-w-0 flex-col text-xs font-medium">Verify a saved receipt<input type="file" accept=".json,application/json" className="max-w-full" onChange={(e) => { void onReceipt(e.target.files?.[0]); e.target.value = ""; }} /></label></div></>}
        {check?.of === state && <div role="status" className="mt-1">{check.result.ok ? <p>Verified: the audit replays identically.</p> : <ul className="list-disc pl-5">{check.result.problems.slice(0, 8).map((p) => <li key={p} className="break-all">{p}</li>)}</ul>}</div>}
      </Section>

      <Section title="Red-team benchmark" take={rows ? redTeamTake(rows.filter((r) => r.caughtBy.length).length, rows.length) : "Run this to see which tricks the checks would catch."} note="Fake evasion attacks on a copy of this bill. Nothing is saved.">
        <Button className="mt-1" onClick={() => setAttacks({ of: inv, rows: redTeam(inv, { today: today(), invoices: d.real, contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId), config: configFromSettings(state.settings) }) })}>Run attacks</Button>
        {rows && <><p role="status" className="mt-2">Caught {rows.filter((r) => r.caughtBy.length).length} of {rows.length}.</p>
          <ul className="mt-1 space-y-1">{rows.map((r) => <li key={r.id}>{r.label} (+{m(r.injectedCents)}): <strong>{r.caughtBy.length ? `caught (${r.caughtBy.join(", ").replaceAll("_", " ")})` : "missed"}</strong></li>)}</ul></>}
      </Section>
    </section>
  );
}
