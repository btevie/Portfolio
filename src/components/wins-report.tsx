"use client";
import { useMemo, useState } from "react";
import { Button, Disclosure } from "@/components/ui";
import { D, formatMoney } from "@/lib/audit/money";
import { RULE_META } from "@/lib/audit/engine";
import { useAudited } from "@/lib/data/hooks";
import { actionQueue, recoveryStats, stakeSplit } from "@/lib/data/selectors";
import { downloadBlob } from "@/lib/download";
import { isSimulated } from "@/lib/evidence";
import { winsReport, type WinsInput } from "@/lib/polish";

/** A printable summary of what was caught. Vendor names are hidden until the person chooses to show them. */
export function WinsReport() {
  const { state, audits } = useAudited();
  const [hide, setHide] = useState(true);
  const [msg, setMsg] = useState("");
  const input = useMemo<WinsInput>(() => {
    const real = state.invoices.filter((i) => !i.isCredit && !isSimulated(i));
    const own = real.filter((i) => i.source === "upload");
    const sample = own.length === 0; // with nothing of the person's own, the example is clearly labelled
    const bills = sample ? real : own;
    const ids = new Set(bills.map((i) => i.id));
    const currency = state.settings.currency;
    const cases = state.recovery.filter((r) => (sample ? true : r.source !== "demo"));
    const scoped = { ...state, invoices: state.invoices.filter((i) => i.isCredit || ids.has(i.id)), recovery: cases };
    const stats = recoveryStats(cases, currency, state);
    const noCase = stakeSplit(scoped, audits).find((t) => t.currency === currency)?.noCase ?? D(0);
    const wins = actionQueue(scoped, audits).filter((q) => ids.has(q.invoice.id) && q.invoice.currency === currency && D(q.finding.amountAtRisk).gt(0))
      .sort((a, b) => D(b.finding.amountAtRisk).comparedTo(D(a.finding.amountAtRisk))).slice(0, 3)
      .map((q) => ({ vendor: q.invoice.vendorName, check: RULE_META.find((r) => r.id === q.finding.ruleId)?.name ?? "Check", amount: q.finding.amountAtRisk, currency }));
    return { currency, caught: stats.potential.plus(noCase).toFixed(2), recovered: stats.recovered.toFixed(2), bills: bills.length, wins, sample };
  }, [state, audits]);
  if (D(input.caught).lte(0) && D(input.recovered).lte(0)) return null;
  const report = winsReport(input, hide);
  async function copy() { try { await navigator.clipboard.writeText(report.text); setMsg("Report copied."); } catch { setMsg("Could not copy. Use Download instead."); } }
  function print() {
    document.body.dataset.print = "wins";
    window.addEventListener("afterprint", () => { delete document.body.dataset.print; }, { once: true });
    window.print();
  }
  return (
    <Disclosure title="Wins and savings card" subtitle="Share-safe summary to copy, download or print">
      <div data-wins data-testid="wins-report" className="rounded-xl bg-muted p-4">
        {input.sample && <p className="mb-2 text-xs font-semibold text-warn">Sample data, not your bills</p>}
        <dl className="grid grid-cols-2 gap-3">
          <div><dt className="text-xs text-muted-foreground">Possible overcharges caught</dt><dd className="num font-heading text-2xl font-semibold">{formatMoney(input.caught, input.currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Recorded as recovered</dt><dd className="num font-heading text-2xl font-semibold text-ok">{formatMoney(input.recovered, input.currency)}</dd></div>
        </dl>
        {report.wins.length > 0 && <ol aria-label="Top catches" className="mt-3 divide-y divide-line text-sm">{report.wins.map((w, i) => <li key={i} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 break-words">{w.check}, {w.vendor}</span><span className="num shrink-0 font-semibold">{formatMoney(w.amount, w.currency)}</span></li>)}</ol>}
        <p className="mt-2 text-xs text-muted-foreground">{input.bills} bills checked, {input.currency} only. Possible amounts are not confirmed. Made with Overbill.</p>
      </div>
      <label className="mt-3 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={hide} onChange={(e) => { setHide(e.target.checked); setMsg(""); }} />Hide vendor names</label>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={() => void copy()} className="min-h-11">Copy report</Button>
        <Button onClick={() => downloadBlob(new Blob([report.text], { type: "text/plain" }), "overbill-savings-report.txt")} className="min-h-11">Download</Button>
        <Button onClick={print} className="min-h-11">Print</Button>
      </div>
      <p role="status" className="mt-2 text-xs text-muted-foreground">{msg}</p>
    </Disclosure>
  );
}
